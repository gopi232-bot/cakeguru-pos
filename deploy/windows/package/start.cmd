@echo off
rem Runs BakeWise and starts it again if it stops. Used by the Windows startup task.
cd /d "%~dp0"
call "%~dp0port.cmd"
set "DB_PATH=%~dp0..\data\bakewise.db"
:loop
"%~dp0node.exe" server\index.js >> "%~dp0..\data\server.log" 2>&1
echo %date% %time% BakeWise stopped, starting again in 5 seconds >> "%~dp0..\data\server.log"
ping -n 6 127.0.0.1 > nul
goto loop
