@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 20 or newer is required. Install it from https://nodejs.org and run this again.
  pause
  exit /b 1
)
node install.js %*
rem Keep the window open when it was double-clicked.
if "%~1"=="" pause
