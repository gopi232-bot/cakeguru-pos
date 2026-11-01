@echo off
rem Double-click before a demo: rebuilds the made-up Sunrise Bakes bakery from scratch (never touches the shop's own data).
cd /d "%~dp0"
node scripts\demo-build.mjs
echo.
echo Demo logins: data\demo\DEMO-LOGINS.txt
pause
