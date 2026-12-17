@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
 echo Please install Node.js 24 from https://nodejs.org/en/download
 pause
 exit /b 1
)
if not exist "node_modules\@fontsource\montserrat" (
 call npm ci
 if errorlevel 1 (
  pause
  exit /b 1
 )
)
echo Keep this window open. Use the local key and PIN printed below.
start "" /b powershell.exe -NoProfile -Command "Start-Sleep -Seconds 2; Start-Process 'http://localhost:3000'"
call npm run dev
pause
