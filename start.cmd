@echo off
rem Double-click to start Claudia. The first start also installs what it needs.
setlocal
title Claudia
cd /d "%~dp0"
echo.
echo   Starting Claudia. One moment...

node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 20 ? 0 : 1)" 2>nul
if errorlevel 1 (
  echo.
  echo   Claudia needs Node.js 20 or newer. Install it from https://nodejs.org
  echo   and start this again.
  goto failed
)

rem The copy tells whether what is installed still fits.
fc /b package-lock.json node_modules\.claudia-lock >nul 2>nul
if errorlevel 1 (
  echo.
  echo   Installing what it needs. This can take a few minutes the first time.
  echo   Phones you have paired stay paired.
  echo.
  rem What an older one is using can't be replaced.
  if exist node_modules (
    node older.mjs
    if errorlevel 1 goto failed
  )
  call npm install --no-audit --no-fund
  if errorlevel 1 (
    echo.
    echo   The installation did not work. Check your internet connection, close any
    echo   other Claudia window and start this again.
    goto failed
  )
  copy /y package-lock.json node_modules\.claudia-lock >nul
)

node build.mjs >nul
if errorlevel 1 goto failed

rem Only now: had something gone wrong before, the older one would still run.
node older.mjs
if errorlevel 1 goto failed

node dist\server.mjs %*
if errorlevel 1 goto failed
exit /b 0

:failed
echo.
pause
exit /b 1
