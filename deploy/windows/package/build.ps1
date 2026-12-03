# Builds BakeWise-Setup.zip from a tested copy of the program. Holds no data folder, no settings and no sign-ins.
#   powershell -ExecutionPolicy Bypass -File deploy\windows\package\build.ps1 -Source <program folder> -Out <zip> -Label <version>
param([Parameter(Mandatory)][string]$Source, [Parameter(Mandatory)][string]$Out, [Parameter(Mandatory)][string]$Label)
$ErrorActionPreference = 'Stop'
$work = Join-Path ([IO.Path]::GetTempPath()) ("bakewise-" + [guid]::NewGuid().ToString('N'))
$root = Join-Path $work 'BakeWise Setup'
$app = Join-Path $root 'app'
New-Item -ItemType Directory -Force $app | Out-Null
try {
  foreach ($d in 'server', 'public', 'node_modules') { Copy-Item (Join-Path $Source $d) $app -Recurse }
  New-Item -ItemType Directory (Join-Path $app 'scripts') | Out-Null
  foreach ($f in 'backup.js', 'restore.js', 'set-login.js', 'device-code.js') { Copy-Item (Join-Path $Source "scripts\$f") (Join-Path $app 'scripts') }
  foreach ($f in 'package.json', 'package-lock.json') { Copy-Item (Join-Path $Source $f) $app }
  $node = (Get-Command node.exe).Source
  Copy-Item $node $app
  foreach ($f in 'start.cmd', 'run.cmd') { Copy-Item (Join-Path $PSScriptRoot $f) $app }
  foreach ($f in 'install.ps1', '1 Install BakeWise.cmd', '2 Counter shortcut.cmd', 'START HERE.txt') { Copy-Item (Join-Path $PSScriptRoot $f) $root }
  New-Item -ItemType Directory (Join-Path $root 'manuals') | Out-Null
  foreach ($f in '2-admin-guide.pdf', '3-user-guide.pdf', '4-go-live-and-handover.pdf') { Copy-Item (Join-Path $Source "docs\manuals\pdf\$f") (Join-Path $root 'manuals') }
  "BakeWise $Label`r`nNode.js $(& $node -v)`r`nBuilt $(Get-Date -Format 'yyyy-MM-dd HH:mm')" | Set-Content (Join-Path $root 'VERSION.txt') -Encoding ascii
  $bad = Get-ChildItem $root -Recurse -File -Include *.db, *.sqlite, *.sqlite-wal, .env*, *LOGINS*, *.key
  if ($bad) { throw "Refusing to pack: $($bad.FullName -join ', ')" }
  New-Item -ItemType Directory -Force (Split-Path $Out) | Out-Null
  if (Test-Path $Out) { Remove-Item $Out }
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  [IO.Compression.ZipFile]::CreateFromDirectory($work, $Out)
  Get-FileHash $Out -Algorithm SHA256 | Select-Object -ExpandProperty Hash
} finally { Remove-Item $work -Recurse -Force }
