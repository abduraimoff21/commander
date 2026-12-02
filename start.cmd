@echo off
rem Starts Commander (if it is not already running) and opens it in its own window.
rem "start.cmd /background" starts it without opening the window.
cd /d "%~dp0"
set "PORT=4545"
for /f "usebackq delims=" %%p in (`node -p "require('./lib/paths').config.port"`) do set "PORT=%%p"
netstat -ano | findstr /c:":%PORT% " | findstr LISTENING >nul
if errorlevel 1 (
  start "Commander server" /min cmd /c "node server.js"
  timeout /t 2 /nobreak >nul
)
if /i "%~1"=="/background" exit /b 0
start "" msedge --app=http://127.0.0.1:%PORT%
