@echo off
rem Starts Cake Guru POS and restarts it if it ever stops. Used by the startup task (install-startup-task.ps1).
cd /d "%~dp0..\.."
rem set BACKUP_DIR=C:\Users\Shop\OneDrive\Cake Guru backups
:loop
node server\index.js >> data\server.log 2>&1
echo %date% %time% Cake Guru stopped, restarting in 5 seconds >> data\server.log
timeout /t 5 /nobreak > nul
goto loop
