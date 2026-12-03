# Copies the BakeWise cloud's nightly backups from the server to this computer. Nothing on the server changes.
#   powershell -ExecutionPolicy Bypass -File deploy\cloud\pull-backups.ps1 -Server ubuntu@<server IP> -Key <your SSH key file> -To <folder>
# Keep -To on an encrypted disk (BitLocker): the files hold every bakery's records.
param(
  [Parameter(Mandatory)][string]$Server,
  [Parameter(Mandatory)][string]$Key,
  [Parameter(Mandatory)][string]$To,
  [string]$Folder = '/opt/bakewise-backups'
)
New-Item -ItemType Directory -Force $To | Out-Null
$tmp = Join-Path $To 'incoming'
New-Item -ItemType Directory -Force $tmp | Out-Null
& scp -p -i $Key "${Server}:$Folder/*" "$tmp"
if ($LASTEXITCODE -ne 0) { Write-Error 'The backups could not be copied. Nothing already saved here was touched.'; exit 1 }
Get-ChildItem $tmp -File | Move-Item -Destination $To -Force
$newest = Get-ChildItem $To -File | Where-Object { $_.Name -match '\.(db|json\.gz)$' } | Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $newest) { Write-Error 'No backup was found.'; exit 1 }
$hours = [math]::Round(((Get-Date) - $newest.LastWriteTime).TotalHours)
if ($hours -gt 30) { Write-Warning "The newest backup is $hours hours old: $($newest.Name). Check the server." } else { Write-Output "Newest: $($newest.Name), $hours hours old." }
