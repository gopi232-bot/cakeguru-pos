@echo off
rem Run on each Windows counter. Makes a desktop shortcut to the shop's BakeWise server.
echo Type the counter address shown on the server computer.
set /p "ADDR=For example http://192.168.1.10:3000 : "
powershell -NoProfile -Command "$a=$env:ADDR.Trim().TrimEnd('/'); if ($a -notmatch '^http://[0-9A-Za-z.\-]+:\d+$') { Write-Host 'That address does not look right.'; exit 1 }; try { if ((Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 ($a + '/healthz')).StatusCode -ne 200) { throw 1 } } catch { Write-Host 'Cannot reach BakeWise there. Check the address and the network.'; exit 1 }; $f=Join-Path ([Environment]::GetFolderPath('Desktop')) 'BakeWise POS.url'; Set-Content $f ('[InternetShortcut]' + [Environment]::NewLine + 'URL=' + $a + '/') -Encoding ascii; Write-Host 'BakeWise POS is on the desktop.'"
pause
