# Run once in an administrator PowerShell on the shop PC:
#   powershell -ExecutionPolicy Bypass -File deploy\windows\install-startup-task.ps1
# Creates a scheduled task that starts Cake Guru when the PC boots, before anyone signs in.
$start = Join-Path $PSScriptRoot 'start-cake-guru.cmd'
$action = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument "/c `"$start`""
$trigger = New-ScheduledTaskTrigger -AtStartup
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -StartWhenAvailable
$principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType S4U -RunLevel Limited
Register-ScheduledTask -TaskName 'Cake Guru POS' -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force
Start-ScheduledTask -TaskName 'Cake Guru POS'
Write-Host 'Cake Guru POS will now start with Windows. Check http://localhost:3000'
