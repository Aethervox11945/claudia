@echo off
rem Restarts Claudia once all running answers are finished.
setlocal
title Claudia
cd /d "%~dp0"
node restart.mjs
if not errorlevel 1 exit /b 0
echo.
rem Leaves time to read what went wrong, without waiting for a key.
ping -n 30 127.0.0.1 >nul
exit /b 1
