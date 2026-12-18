# BeeDazzle installer for Windows: per user, no administrator rights. Source: https://github.com/paulantir0/beedazzle
#   powershell -NoProfile -ExecutionPolicy Bypass -c "irm https://beedazzle.app/install-windows.ps1 | iex"
# Options work as parameters when this file is run directly (powershell -File install-windows.ps1 -NoOpen)
# or through a script block:
#   powershell -NoProfile -ExecutionPolicy Bypass -c "& ([scriptblock]::Create((irm https://beedazzle.app/install-windows.ps1))) -NoOpen"
# and, for "irm | iex", which cannot pass parameters, as environment variables:
#   -Destination <dir>   BEEDAZZLE_DESTINATION   install into <dir>\BeeDazzle (default %LOCALAPPDATA%\Programs)
#   -NoOpen              BEEDAZZLE_NO_OPEN=1     do not start BeeDazzle afterwards
#   -Background          BEEDAZZLE_BACKGROUND=1  start it without its window, as at login (in-app updates)
#   -LogFile <file>      BEEDAZZLE_LOG_FILE      also write what it says to <file> (in-app updates read it)
#   -Archive <zip>       BEEDAZZLE_ARCHIVE       a local release zip ...
#   -Manifest <json>     BEEDAZZLE_MANIFEST      ... and its windows-release.json (give both or neither)
# It changes only <dir>\BeeDazzle (keeping the previous copy next to it as BeeDazzle-backup-*), the
# Start menu shortcut and, for this account, beedazzle:// links (HKCU\Software\Classes\beedazzle).
# Keep this file ASCII: Windows PowerShell 5.1 reads it as ANSI.
param(
  [string]$Archive = $env:BEEDAZZLE_ARCHIVE,
  [string]$Manifest = $env:BEEDAZZLE_MANIFEST,
  [string]$Destination = $env:BEEDAZZLE_DESTINATION,
  [switch]$NoOpen = ($env:BEEDAZZLE_NO_OPEN -eq '1'),
  [switch]$Background = ($env:BEEDAZZLE_BACKGROUND -eq '1'),
  [string]$LogFile = $env:BEEDAZZLE_LOG_FILE
)
# An in-app update runs this hidden: what it says goes to the log file the app reads.
$logging = $false
if ($LogFile) { try { Start-Transcript -LiteralPath $LogFile -Append | Out-Null; $logging = $true } catch {} }

try {
  # A script block keeps the installer's variables and helpers out of the caller's session (irm | iex
  # runs in it) and makes every failure an exception, so nothing below continues after an error.
  & {
    param([string]$Archive, [string]$Manifest, [string]$Destination, [bool]$NoOpen, [bool]$Background)
    $ErrorActionPreference = 'Stop'
    # Windows PowerShell 5.1 downloads many times slower while it draws a progress bar.
    $ProgressPreference = 'SilentlyContinue'

    function Resolve-UserPath([string]$Path) {
      if ([IO.Path]::IsPathRooted($Path)) { return [IO.Path]::GetFullPath($Path) }
      # .NET resolves relative paths against the process directory, not PowerShell's location.
      return [IO.Path]::GetFullPath([IO.Path]::Combine((Get-Location -PSProvider FileSystem).ProviderPath, $Path))
    }
    function Get-Sha256([string]$Path) {
      $sha = [Security.Cryptography.SHA256]::Create()
      $stream = [IO.File]::OpenRead($Path)
      try { return ([BitConverter]::ToString($sha.ComputeHash($stream)) -replace '-', '').ToLowerInvariant() }
      finally { $stream.Dispose(); $sha.Dispose() }
    }
    function Save-Https([string]$Url, [string]$OutFile) {
      # Both PowerShell 5.1 (.NET Framework) and 7 refuse to follow an https -> http redirect.
      Invoke-WebRequest -UseBasicParsing -Uri $Url -OutFile $OutFile
    }
    function Move-Folder([string]$From, [string]$To) {
      # Windows can hold the directory open after the app exits. Give access, sharing
      # and lock violations up to 15 seconds. Other rename errors should fail at once.
      for ($try = 1; ; $try++) {
        try { [IO.Directory]::Move($From, $To); return }
        catch {
          $cause = $_.Exception.GetBaseException()
          $code = $cause.HResult -band 0xffff
          if ($code -notin 5, 32, 33) { throw }
          if ($try -ge 31) { throw "Could not move $From to $To. Close any window or program using it and try again. ($($cause.Message))" }
          if ($try -eq 5) { Write-Host 'Waiting for Windows to release the BeeDazzle folder...' }
          Start-Sleep -Milliseconds 500
        }
      }
    }
    # Processes of BeeDazzle: the installed BeeDazzle.exe (the app, Electron's helper processes and
    # the companion all run it), or an older copy's node.exe (the installed one, or any copy's shell).
    # A path in its long form. Windows keeps a program's path as it was started, so a copy started
    # through a short 8.3 name (C:\Users\RUNNER~1\...) has to be compared in the same form as ours.
    function Get-LongPath([string]$Path) {
      if (-not $Path) { return $Path }
      try {
        if (-not ('BeeDazzleInstall.LongPath' -as [type])) {
          Add-Type -Namespace BeeDazzleInstall -Name LongPath -MemberDefinition '[DllImport("kernel32.dll", CharSet = CharSet.Unicode)] public static extern uint GetLongPathNameW(string shortPath, System.Text.StringBuilder longPath, uint size);'
        }
        $buffer = New-Object System.Text.StringBuilder 32768
        $length = [BeeDazzleInstall.LongPath]::GetLongPathNameW($Path, $buffer, [uint32]$buffer.Capacity)
        if ($length -gt 0 -and $length -lt $buffer.Capacity) { return $buffer.ToString() }
      } catch { }
      return $Path
    }
    function Test-SamePath([string]$A, [string]$B) { return [bool]$A -and [bool]$B -and ($A -ieq $B -or (Get-LongPath $A) -ieq (Get-LongPath $B)) }
    # beedazzle:// links (the website's Install button for an app's mod) start BeeDazzle.exe with the
    # link, for this account only. The app rewrites the key at start when its command names another exe
    # (Electron's setAsDefaultProtocolClient), so the command is the one Electron writes.
    function Register-Links([string]$Exe) {
      $key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Software\Classes\beedazzle')
      try {
        $key.SetValue('', 'URL:BeeDazzle')
        $key.SetValue('URL Protocol', '')
        $icon = $key.CreateSubKey('DefaultIcon')
        try { $icon.SetValue('', $Exe + ',0') } finally { $icon.Dispose() }
        $command = $key.CreateSubKey('shell\open\command')
        try { $command.SetValue('', '"' + $Exe + '" "%1"') } finally { $command.Dispose() }
      } finally { $key.Dispose() }
    }
    function Get-BeeDazzleProcess([string]$AppExe, [string]$NodeExe) {
      @(Get-CimInstance -ClassName Win32_Process -Filter "Name = 'BeeDazzle.exe' OR Name = 'node.exe'" -ErrorAction SilentlyContinue | Where-Object {
        ($_.ExecutablePath -and ((Test-SamePath $_.ExecutablePath $AppExe) -or (Test-SamePath $_.ExecutablePath $NodeExe))) -or
        ($_.Name -ieq 'node.exe' -and $_.CommandLine -and $_.CommandLine -match '[\\/]desktop[\\/]host[\\/]host\.mjs')
      })
    }

    if ([Environment]::OSVersion.Platform -ne 'Win32NT') { throw 'This installer is for Windows. On a Mac, use install-macos.sh.' }
    $os = [Environment]::OSVersion.Version
    $arch = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
    # Windows 11 on Arm runs x64 programs; Windows 10 on Arm does not.
    if ($os.Major -lt 10 -or -not ($arch -eq 'AMD64' -or ($arch -eq 'ARM64' -and $os.Build -ge 22000))) {
      throw 'BeeDazzle needs 64-bit Windows 10 or 11 (or Windows 11 on Arm).'
    }
    if ([bool]$Archive -ne [bool]$Manifest) { throw 'Supply both -Archive and -Manifest, or neither.' }
    $elevated = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
    if ($elevated) { Write-Host 'This window runs as administrator. BeeDazzle installs for the account running it, and will not be started from here.' -ForegroundColor Yellow }
    # Older .NET Framework defaults can lack TLS 1.2; this lasts only for this PowerShell process.
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem

    if (-not $Destination) {
      if (-not $env:LOCALAPPDATA) { throw 'LOCALAPPDATA is not set; choose a folder with -Destination.' }
      $Destination = [IO.Path]::Combine($env:LOCALAPPDATA, 'Programs')
    }
    $Destination = Resolve-UserPath $Destination
    $installDir = [IO.Path]::Combine($Destination, 'BeeDazzle')
    $appExe = [IO.Path]::Combine($installDir, 'BeeDazzle.exe')
    # An installed copy from before BeeDazzle.exe: node.exe running desktop\host\host.mjs.
    $nodeExe = [IO.Path]::Combine($installDir, 'node.exe')
    $hostMjs = [IO.Path]::Combine($installDir, 'desktop\host\host.mjs')

    $temp = [IO.Path]::Combine([IO.Path]::GetTempPath(), 'beedazzle-install-' + [guid]::NewGuid().ToString('N'))
    $stage = $null
    $stopped = $false
    $startArgs = @()
    if ($Background) { $startArgs = @('--background') }
    [void][IO.Directory]::CreateDirectory($temp)
    try {
      if ($Manifest) { $manifestPath = Resolve-UserPath $Manifest }
      else {
        $manifestPath = [IO.Path]::Combine($temp, 'windows-release.json')
        Save-Https 'https://beedazzle.app/download/windows-release.json' $manifestPath
      }
      $release = [IO.File]::ReadAllText($manifestPath) | ConvertFrom-Json
      $fields = @($release.PSObject.Properties | ForEach-Object { $_.Name })
      foreach ($field in 'version', 'file', 'architecture', 'sha256', 'signed') {
        if ($fields -notcontains $field) { throw 'Unexpected release manifest.' }
      }
      $version = $release.version
      # \z, not $: in .NET a $ also matches before a final newline.
      $valid = $version -is [string] -and $version -cmatch '^[0-9]+\.[0-9]+\.[0-9]+\z' -and
        $release.file -is [string] -and $release.file -ceq "BeeDazzle-windows-$version-x64.zip" -and
        $release.architecture -ceq 'x64' -and $release.sha256 -is [string] -and $release.sha256 -cmatch '^[a-f0-9]{64}\z' -and
        $release.signed -is [bool]
      if (-not $valid) { throw 'Unexpected release manifest.' }
      # Nothing signs the Windows build yet; a manifest claiming a signature is not one this script published.
      if ($release.signed) { throw 'This installer cannot check a signed release. Download the installer again from https://beedazzle.app.' }
      Write-Host "BeeDazzle $version is a preview without a code signature; the download is checked against its published SHA-256."

      if ($Archive) { $archivePath = Resolve-UserPath $Archive }
      else {
        $archivePath = [IO.Path]::Combine($temp, $release.file)
        Write-Host "Downloading BeeDazzle $version..."
        Save-Https "https://beedazzle.app/download/$($release.file)" $archivePath
      }
      if ((Get-Sha256 $archivePath) -cne $release.sha256) { throw 'The download checksum is wrong. Your installed copy was not changed.' }

      # Every entry must sit inside BeeDazzle/, with no traversal, drive or stream names.
      $zip = [IO.Compression.ZipFile]::OpenRead($archivePath)
      try {
        foreach ($entry in $zip.Entries) {
          $name = $entry.FullName
          $bad = -not $name.StartsWith('BeeDazzle/', [StringComparison]::Ordinal) -or $name.Contains('\') -or $name.Contains(':') -or $name.Contains([string][char]0)
          foreach ($part in $name.TrimEnd('/').Split('/')) { if ($part -eq '' -or $part -eq '.' -or $part -eq '..') { $bad = $true } }
          if ($bad) { throw 'Unexpected archive paths. Your installed copy was not changed.' }
        }
      } finally { $zip.Dispose() }

      $running = Get-BeeDazzleProcess $appExe $nodeExe
      # An agent app's MCP proxy (BeeDazzle.exe, or an older node.exe, running desktop\mcp-stdio.mjs)
      # holds the program open, so the folder cannot be replaced under it. Say so before anything is stopped.
      if (@($running | Where-Object { $_.CommandLine -and $_.CommandLine -match '[\\/]desktop[\\/]mcp-stdio\.mjs' }).Count -gt 0) {
        throw 'An agent app is connected to BeeDazzle (Claude Desktop, Cursor or another MCP client). Close it, then run this installer again.'
      }
      if ($running.Count -gt 0) {
        $ours = @($running | Where-Object { (Test-SamePath $_.ExecutablePath $appExe) -or (Test-SamePath $_.ExecutablePath $nodeExe) })
        $quit = $null
        # The running copy quits normally (it saves and stops the companion); nothing is force-closed.
        if ($ours.Count -gt 0 -and [IO.File]::Exists($appExe)) {
          Write-Host 'Asking the running BeeDazzle to quit...'
          $quit = Start-Process -FilePath $appExe -ArgumentList '--quit' -WorkingDirectory $installDir -WindowStyle Hidden -PassThru
        } elseif ($ours.Count -gt 0 -and [IO.File]::Exists($nodeExe) -and [IO.File]::Exists($hostMjs)) {
          # A copy from before BeeDazzle.exe.
          Write-Host 'Asking the running BeeDazzle to quit...'
          $quit = Start-Process -FilePath $nodeExe -ArgumentList @(('"' + $hostMjs + '"'), '--quit') -WorkingDirectory $installDir -WindowStyle Hidden -PassThru
        }
        if ($quit) {
          $stopped = $true
          try {
            if (-not $quit.WaitForExit(15000)) { throw 'BeeDazzle is still closing. Wait for it to quit and try again.' }
          } finally { $quit.Dispose() }
          $deadline = (Get-Date).AddSeconds(10)
          while ((Get-BeeDazzleProcess $appExe $nodeExe).Count -gt 0 -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 500 }
        }
        if ((Get-BeeDazzleProcess $appExe $nodeExe).Count -gt 0) { throw 'BeeDazzle is still running. Quit it from its window, then run this installer again.' }
      }

      [void][IO.Directory]::CreateDirectory($Destination)
      if ([IO.Directory]::Exists($installDir) -or [IO.File]::Exists($installDir)) {
        $current = Get-Item -LiteralPath $installDir -Force
        if ($current.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'The destination is a link; choose another folder with -Destination.' }
        $looksOurs = $current.PSIsContainer -and [IO.File]::Exists([IO.Path]::Combine($installDir, 'VERSION')) -and [IO.File]::Exists([IO.Path]::Combine($installDir, 'desktop\companion.mjs'))
        if (-not $looksOurs) { throw "Another program occupies $installDir; nothing was replaced." }
      }

      # Unpack next to the destination, so the final step is a rename on the same drive.
      $stage = [IO.Path]::Combine($Destination, '.beedazzle-install-' + [guid]::NewGuid().ToString('N'))
      [void][IO.Directory]::CreateDirectory($stage)
      # ZipFile does not copy a downloaded zip's Mark of the Web onto the files it writes (Explorer's
      # "Extract all" does), so BeeDazzle.exe starts without a SmartScreen prompt and nothing is unblocked here.
      [IO.Compression.ZipFile]::ExtractToDirectory($archivePath, $stage)
      $newApp = [IO.Path]::Combine($stage, 'BeeDazzle')
      foreach ($file in 'BeeDazzle.exe', 'VERSION', 'beedazzle.ico', 'resources\app\package.json', 'desktop\host\host.mjs', 'desktop\companion.mjs', 'extension\manifest.json') {
        if (-not [IO.File]::Exists([IO.Path]::Combine($newApp, $file))) { throw 'The archive does not contain a complete BeeDazzle. Your installed copy was not changed.' }
      }
      if ([IO.File]::ReadAllText([IO.Path]::Combine($newApp, 'VERSION')).Trim() -cne $version) { throw 'The archive does not contain the expected BeeDazzle version.' }

      $programs = [Environment]::GetFolderPath('Programs')
      $shortcut = [IO.Path]::Combine($programs, 'BeeDazzle.lnk')
      $hadShortcut = [IO.File]::Exists($shortcut)
      $previousShortcut = [IO.Path]::Combine($stage, 'BeeDazzle.lnk.previous')
      $backup = $null
      $replaced = $false
      try {
        if ([IO.Directory]::Exists($installDir)) {
          $backup = [IO.Path]::Combine($Destination, 'BeeDazzle-backup-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + $PID)
          Move-Folder $installDir $backup
        }
        Move-Folder $newApp $installDir
        $replaced = $true
        if ($hadShortcut) { [IO.File]::Copy($shortcut, $previousShortcut) }
        [void][IO.Directory]::CreateDirectory($programs)
        $link = (New-Object -ComObject WScript.Shell).CreateShortcut($shortcut)
        $link.TargetPath = $appExe
        $link.Arguments = ''
        $link.WorkingDirectory = $installDir
        $link.IconLocation = $appExe + ',0'
        $link.WindowStyle = 1 # a normal window
        $link.Description = 'BeeDazzle'
        $link.Save()
      } catch {
        # Put everything back as it was: the new copy goes into the stage folder, which is removed below.
        if ($replaced) { Move-Folder $installDir ([IO.Path]::Combine($stage, 'failed')) }
        if ($backup -and [IO.Directory]::Exists($backup) -and -not [IO.Directory]::Exists($installDir)) { Move-Folder $backup $installDir; $backup = $null }
        if ($hadShortcut -and [IO.File]::Exists($previousShortcut)) { [IO.File]::Copy($previousShortcut, $shortcut, $true) }
        elseif (-not $hadShortcut -and [IO.File]::Exists($shortcut)) { Remove-Item -LiteralPath $shortcut -Force }
        throw
      }
      # After the new copy is in place, and never a reason to undo it: the app registers links itself too.
      try { Register-Links $appExe }
      catch { Write-Host ('BeeDazzle links (beedazzle://) could not be registered: ' + $_.Exception.Message) -ForegroundColor Yellow }

      Write-Host "Installed BeeDazzle $version in $installDir"
      if ($backup) { Write-Host "Previous copy kept at $backup" }
      Write-Host 'Start it any time from the Start menu: BeeDazzle.'
      if (-not $NoOpen -and -not $elevated) {
        if ($startArgs.Count -gt 0) { Start-Process -FilePath $appExe -ArgumentList $startArgs -WorkingDirectory $installDir }
        else { Start-Process -FilePath $appExe -WorkingDirectory $installDir }
      }
    } catch {
      # It was running before this update stopped it: the copy that is back starts again the same way.
      if ($stopped -and [IO.File]::Exists($appExe) -and (Get-BeeDazzleProcess $appExe $nodeExe).Count -eq 0 -and -not $elevated) {
        Write-Host 'The update did not finish; starting the previous copy again.'
        if ($startArgs.Count -gt 0) { Start-Process -FilePath $appExe -ArgumentList $startArgs -WorkingDirectory $installDir }
        else { Start-Process -FilePath $appExe -WorkingDirectory $installDir }
      }
      throw
    } finally {
      if ($stage -and [IO.Directory]::Exists($stage)) { Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue }
      if ([IO.Directory]::Exists($temp)) { Remove-Item -LiteralPath $temp -Recurse -Force -ErrorAction SilentlyContinue }
    }
  } -Archive $Archive -Manifest $Manifest -Destination $Destination -NoOpen ([bool]$NoOpen) -Background ([bool]$Background)
  if ($logging) { Stop-Transcript | Out-Null }
} catch {
  Write-Host ('BeeDazzle was not installed: ' + $_.Exception.Message) -ForegroundColor Red
  if ($logging) { Stop-Transcript | Out-Null }
  # Run as a file, report failure in the exit code. Through irm | iex, exit would close the
  # person's PowerShell window, so the message above is the whole answer.
  if ($PSCommandPath) { exit 1 }
}
