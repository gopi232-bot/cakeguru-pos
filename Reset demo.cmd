@echo off
rem Double-click before a demo: rebuilds the made-up Sunrise Bakes bakery from scratch (never touches the shop's own data).
rem A running demo is stopped first, because it keeps the demo database open.
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0deploy\windows\stop-demo.ps1"
node scripts\demo-build.mjs
if errorlevel 1 (
  echo.
  echo The demo could not be rebuilt. See the message above. Is Docker ^(PostgreSQL^) running?
  pause
  exit /b 1
)
echo.
echo Demo logins: data\demo\DEMO-LOGINS.html ^(printable^) or DEMO-LOGINS.txt
echo To run the demo: double-click "Start demo.cmd" ^(public link^), or run "npm run demo" ^(this PC only^).
pause
