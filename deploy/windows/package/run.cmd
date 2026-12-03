@echo off
rem For BakeWise support only:  run.cmd backup    run.cmd restore "file"    run.cmd set-login "name" email
cd /d "%~dp0"
call "%~dp0port.cmd"
set "DB_PATH=%~dp0..\data\bakewise.db"
set "TOOL=%~1"
shift
if not exist "%~dp0scripts\%TOOL%.js" (echo Use: backup, restore, set-login or device-code& exit /b 1)
"%~dp0node.exe" "scripts\%TOOL%.js" %1 %2 %3 %4
