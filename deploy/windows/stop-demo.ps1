# Stops the Sunrise Bakes demo if it is running, so it can be rebuilt. Only demo processes are stopped:
# the ones Start demo.cmd recorded, node listening on the demo ports 3300/3310, and "npm run demo" launchers.
# The live till on :3000 and the dashboard on :3110 are never touched.
$root = Resolve-Path (Join-Path $PSScriptRoot '..\..')
$pidFile = Join-Path $root 'data\demo.pids'
$stopped = 0
if (Test-Path $pidFile) {
  foreach ($line in Get-Content $pidFile) {
    $id, $name = $line -split ' ', 2
    Get-Process -Id $id -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -eq $name } | ForEach-Object { Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue; $stopped++ }
  }
  Remove-Item $pidFile -ErrorAction SilentlyContinue
}
foreach ($port in 3300, 3310) {
  Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | ForEach-Object {
    Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -eq 'node' } | ForEach-Object { Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue; $stopped++ }
  }
}
Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -like '*demo-start.mjs*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue; $stopped++ }
if ($stopped) { Write-Host 'Stopped the running demo.'; Start-Sleep -Seconds 1 }
