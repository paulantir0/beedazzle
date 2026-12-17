# Runs once in the new VM, elevated, at the end of the unattended install (create.sh passes it
# as the post-install command, with __USER__ and __PASSWORD__ filled in). Keep it short: it travels
# as one encoded command line.
$ErrorActionPreference = 'Continue'
New-Item -ItemType Directory -Force C:\BeeTest\jobs | Out-Null
Start-Transcript C:\BeeTest\provision.log -Append
# Sign in as the test account after every restart, so the apps under test have a desktop.
$w = 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon'
Set-ItemProperty $w AutoAdminLogon '1'
Set-ItemProperty $w DefaultUserName '__USER__'
Set-ItemProperty $w DefaultPassword '__PASSWORD__'
Set-ItemProperty $w DefaultDomainName $env:COMPUTERNAME
Remove-ItemProperty $w AutoLogonCount -ErrorAction SilentlyContinue
# Never sleep, lock or blank the screen; no restarts for updates while signed in.
powercfg /change standby-timeout-ac 0; powercfg /change monitor-timeout-ac 0; powercfg /hibernate off
$p = 'HKLM:\SOFTWARE\Policies\Microsoft\Windows'
New-Item -Force "$p\Personalization" | New-ItemProperty -Name NoLockScreen -Value 1 -PropertyType DWord -Force | Out-Null
New-Item -Force "$p\WindowsUpdate\AU" | New-ItemProperty -Name NoAutoRebootWithLoggedOnUsers -Value 1 -PropertyType DWord -Force | Out-Null
Set-ItemProperty 'HKCU:\Control Panel\Desktop' ScreenSaveActive '0'
# The job runner comes from the shared folder at every sign-in (runner.ps1 says what it does).
Set-Content C:\BeeTest\boot.ps1 'while (-not (Test-Path \\VBOXSVR\beetest\runner.ps1)) { Start-Sleep 5 }; Copy-Item \\VBOXSVR\beetest\runner.ps1 C:\BeeTest\runner.ps1 -Force; & C:\BeeTest\runner.ps1'
$a = New-ScheduledTaskAction -Execute powershell.exe -Argument '-NoProfile -ExecutionPolicy Bypass -WindowStyle Minimized -File C:\BeeTest\boot.ps1'
$t = New-ScheduledTaskTrigger -AtLogOn -User '__USER__'
$r = New-ScheduledTaskPrincipal -UserId '__USER__' -LogonType Interactive -RunLevel Highest
$s = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew
Register-ScheduledTask 'BeeDazzle Test Runner' -Action $a -Trigger $t -Principal $r -Settings $s -Force
Stop-Transcript
# Once more, so the Guest Additions (shared folder) are fully in place when the runner starts.
shutdown /r /t 30 /c 'BeeDazzle test VM: one restart after setup'
