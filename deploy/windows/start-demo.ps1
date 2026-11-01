# Starts the Sunrise Bakes demo (a made-up bakery in data\demo, never the shop's own data) and a free
# Cloudflare quick tunnel, then shows the public demo link. The link changes every time. Press Enter to stop.
$ErrorActionPreference = 'Stop'
$root = Resolve-Path (Join-Path $PSScriptRoot '..\..')
Set-Location $root
New-Item -ItemType Directory -Force (Join-Path $root 'data') | Out-Null
$Host.UI.RawUI.WindowTitle = 'BakeWise POS demo'
# The demo runs on its own database and port, so the live till on :3000 is never put online.
$env:DB_PATH = Join-Path $root 'data\demo\bakewise-demo.sqlite'
$env:CG_SCHEMA = 'bakewise_demo'
$env:PORT = '3300'
$env:NEXT_PORT = '3310'
$started = @()
$pidFile = Join-Path $root 'data\demo.pids'

function Test-App {
  try { (Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 'http://127.0.0.1:3300/healthz').StatusCode -eq 200 } catch { $false }
}
function Stop-Demo {
  foreach ($p in $script:started) { if (-not $p.HasExited) { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue } }
  Remove-Item $pidFile -ErrorAction SilentlyContinue
}
function Save-Pids { ($script:started | ForEach-Object { "$($_.Id) $($_.ProcessName)" }) | Set-Content $pidFile }

try {
  # A demo window closed with X leaves its hidden processes behind; stop them before starting again.
  if (Test-Path $pidFile) {
    foreach ($line in Get-Content $pidFile) {
      $id, $name = $line -split ' ', 2
      Get-Process -Id $id -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -eq $name } | Stop-Process -Force -ErrorAction SilentlyContinue
    }
    Remove-Item $pidFile -ErrorAction SilentlyContinue
    Start-Sleep -Seconds 1
  }
  if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'Node.js is not installed. Get it from https://nodejs.org (version 22.13 or newer).' }
  $cf = (Get-Command cloudflared -ErrorAction SilentlyContinue).Source
  if (-not $cf) { $cf = @("${env:ProgramFiles(x86)}\cloudflared\cloudflared.exe", "$env:ProgramFiles\cloudflared\cloudflared.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1 }
  if (-not $cf) { throw 'cloudflared is not installed. Run: winget install --id Cloudflare.cloudflared' }

  if (-not (Test-Path $env:DB_PATH)) {
    Write-Host 'Building the Sunrise Bakes demo bakery...'
    & node scripts\demo-build.mjs
    if ($LASTEXITCODE) { throw 'The demo could not be built. Is Docker (PostgreSQL) running?' }
  }
  if (Test-App) {
    Write-Host 'The demo is already running.'
  } else {
    Write-Host 'Starting the demo...'
    # The dashboard needs Docker (PostgreSQL); the online shop below works without it.
    $started += Start-Process node -ArgumentList 'server\integrated\start.js' -WorkingDirectory $root -WindowStyle Hidden -PassThru `
      -RedirectStandardOutput 'data\demo-dashboard.log' -RedirectStandardError 'data\demo-dashboard-errors.log'
    # The old counter till is retired in the demo: this process serves only the online shop and wholesale portal.
    $env:TILL_RETIRED = 'http://localhost:3310/dashboard'
    $started += Start-Process node -ArgumentList 'server\index.js' -WorkingDirectory $root -WindowStyle Hidden -PassThru `
      -RedirectStandardOutput 'data\demo-server.log' -RedirectStandardError 'data\demo-server-errors.log'
    Save-Pids
    $deadline = (Get-Date).AddSeconds(30)
    while (-not (Test-App)) {
      if ((Get-Date) -gt $deadline -or $started[-1].HasExited) { throw 'The demo did not start. See data\demo-server-errors.log' }
      Start-Sleep -Milliseconds 500
    }
  }

  Write-Host 'Opening the public link (takes about 10 seconds)...'
  $log = Join-Path $root 'data\demo-tunnel.log'
  Remove-Item $log -ErrorAction SilentlyContinue
  $started += Start-Process $cf -ArgumentList 'tunnel', '--no-autoupdate', '--url', 'http://localhost:3300' -WindowStyle Hidden -PassThru `
    -RedirectStandardOutput 'data\demo-tunnel-out.log' -RedirectStandardError $log
  Save-Pids
  $url = $null
  $deadline = (Get-Date).AddSeconds(60)
  while (-not $url) {
    if ((Get-Date) -gt $deadline -or $started[-1].HasExited) { throw 'The tunnel did not start. Check the internet connection; details in data\demo-tunnel.log' }
    Start-Sleep -Milliseconds 500
    if (Test-Path $log) { $m = Select-String -Path $log -Pattern 'https://[a-z0-9-]+\.trycloudflare\.com' | Select-Object -First 1; if ($m) { $url = $m.Matches[0].Value } }
  }

  # The new name can take a few seconds to work everywhere.
  $deadline = (Get-Date).AddSeconds(30)
  do { Start-Sleep -Seconds 2; try { $ok = (Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 "$url/healthz").StatusCode -eq 200 } catch { $ok = $false } } until ($ok -or (Get-Date) -gt $deadline)

  try { Set-Clipboard "$url/shop" } catch { }
  Write-Host ''
  Write-Host '  Sunrise Bakes demo is online' -ForegroundColor Green
  Write-Host ''
  Write-Host "  Online shop:       $url/shop" -ForegroundColor Cyan
  Write-Host "  Wholesale portal:  $url/portal"
  Write-Host '  Dashboard/billing: http://localhost:3310/dashboard on this PC'
  Write-Host '  Demo logins:       data\demo\DEMO-LOGINS.txt'
  Write-Host '                     (elsewhere it asks for a setup code: Staff > Devices)'
  Write-Host ''
  Write-Host '  The shop link is copied - paste it into WhatsApp or a browser.'
  Write-Host '  It changes every time you start the demo.'
  Write-Host ''
  Start-Process "$url/shop"
  Write-Host 'Press Enter to stop the demo.'
  [void][Console]::ReadLine()
} catch {
  Write-Host ''
  Write-Host "  $($_.Exception.Message)" -ForegroundColor Red
  Write-Host ''
  Write-Host 'Press Enter to close.'
  [void][Console]::ReadLine()
} finally {
  Stop-Demo
}
