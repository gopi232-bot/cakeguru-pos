# Installs or updates BakeWise on a shop's server computer. Run through "1 Install BakeWise.cmd".
# The program goes to <Target>\app and is replaced on an update. The bakery's data is in <Target>\data and is never replaced.
param([string]$Target = 'C:\BakeWise', [int]$Port = 3000, [switch]$FilesOnly)
$ErrorActionPreference = 'Stop'
$task = 'BakeWise POS'
$app = Join-Path $Target 'app'
$data = Join-Path $Target 'data'
$db = Join-Path $data 'bakewise.db'
function Stop-With($text) { Write-Host ''; Write-Host "  $text" -ForegroundColor Red; exit 1 }

try {
  if (-not $FilesOnly) {
    $me = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
    if (-not $me.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { Stop-With 'Windows administrator permission is needed.' }
  }
  if (-not (Test-Path (Join-Path $PSScriptRoot 'app\server\index.js'))) { Stop-With 'Extract the whole ZIP file first, then run this again.' }

  # On an update, back up first and stop this installation only.
  if (Test-Path $db) {
    Write-Host 'Existing data found. It is kept. Taking a backup first...'
    $env:DB_PATH = $db
    & (Join-Path $app 'node.exe') (Join-Path $app 'scripts\backup.js')
    if ($LASTEXITCODE) { Stop-With 'The backup failed, so nothing was changed.' }
  }
  $old = if ($FilesOnly) { $null } else { Get-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue }
  if ($old) {
    Stop-ScheduledTask -TaskName $task
    $exe = Join-Path $app 'node.exe'
    Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.ExecutablePath -eq $exe } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
    Start-Sleep -Seconds 2
  }
  if (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) {
    if ($old) { Start-ScheduledTask -TaskName $task }
    Stop-With "Another program is already using port $Port. Nothing was installed. Call BakeWise support."
  }

  New-Item -ItemType Directory -Force $data | Out-Null
  $previous = Join-Path $Target 'app-previous'
  if (Test-Path $app) {
    if (Test-Path $previous) { Remove-Item $previous -Recurse -Force }
    Rename-Item $app $previous
  }
  Copy-Item (Join-Path $PSScriptRoot 'app') $app -Recurse
  "@echo off`r`nset PORT=$Port" | Set-Content (Join-Path $app 'port.cmd') -Encoding ascii
  if ($FilesOnly) { Write-Host "Files copied to $Target"; exit 0 }

  # Only administrators may change the program. Only this Windows user and administrators may open the data.
  $user = "$env:USERDOMAIN\$env:USERNAME"
  icacls $Target /inheritance:r /grant '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-18:(OI)(CI)F' "${user}:(OI)(CI)RX" /Q | Out-Null
  if ($LASTEXITCODE) { Stop-With 'The folder could not be protected. Call BakeWise support.' }
  icacls $data /grant "${user}:(OI)(CI)M" /Q | Out-Null
  if ($LASTEXITCODE) { Stop-With 'The data folder could not be protected. Call BakeWise support.' }

  $action = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument "/c `"$(Join-Path $app 'start.cmd')`"" -WorkingDirectory $app
  $settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
  $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType S4U -RunLevel Limited
  Register-ScheduledTask -TaskName $task -Action $action -Trigger (New-ScheduledTaskTrigger -AtStartup) -Settings $settings -Principal $principal -Force | Out-Null

  # Counters on the shop's own network may connect. Public networks may not.
  Remove-NetFirewallRule -DisplayName $task -ErrorAction SilentlyContinue
  New-NetFirewallRule -DisplayName $task -Direction Inbound -Protocol TCP -LocalPort $Port -Profile Private -RemoteAddress LocalSubnet -Action Allow | Out-Null

  $desktop = [Environment]::GetFolderPath('CommonDesktopDirectory')
  foreach ($s in @(@('BakeWise POS', ''), @('BakeWise Dashboard', 'dashboard'))) {
    "[InternetShortcut]`r`nURL=http://localhost:$Port/$($s[1])" | Set-Content (Join-Path $desktop "$($s[0]).url") -Encoding ascii
  }

  Start-ScheduledTask -TaskName $task
  $ok = $false
  foreach ($i in 1..30) {
    try { $ok = (Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 "http://127.0.0.1:$Port/healthz").StatusCode -eq 200 } catch { }
    if ($ok) { break }
    Start-Sleep -Seconds 1
  }
  if (-not $ok) { Stop-With "BakeWise did not start. See $data\server.log and call BakeWise support." }
  Write-Host ''
  Write-Host '  BakeWise is running.' -ForegroundColor Green
  Write-Host "  On this computer:   http://localhost:$Port"
  Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } | ForEach-Object { Write-Host "  On the counters:    http://$($_.IPAddress):$Port" }
  Start-Process "http://localhost:$Port"
} catch { Stop-With $_.Exception.Message }
