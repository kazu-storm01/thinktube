@echo off
title MyPowerApp - Starting...

set PORT_SERVER=3003
set PORT_CLIENT=5173

echo.
echo  ========================================
echo    MyPowerApp  Start Script
echo  ========================================
echo.

:: Stop only Node processes that belong to this workspace.
echo  [1/3] Checking existing processes...

for /f "tokens=5" %%a in ('netstat -aon 2^>nul ^| findstr ":%PORT_SERVER% "') do (
    powershell -NoProfile -Command "$p=Get-CimInstance Win32_Process -Filter 'ProcessId=%%a' -ErrorAction SilentlyContinue; if($p -and $p.Name -match '^node(.exe)?$' -and $p.CommandLine -like '*C:\MyPowerApp\server*'){Stop-Process -Id %%a -Force; exit 0}; exit 1" >nul 2>&1
    if not errorlevel 1 echo        Stopped project server on port %PORT_SERVER% (PID:%%a)
)

for /f "tokens=5" %%a in ('netstat -aon 2^>nul ^| findstr ":%PORT_CLIENT% "') do (
    powershell -NoProfile -Command "$p=Get-CimInstance Win32_Process -Filter 'ProcessId=%%a' -ErrorAction SilentlyContinue; if($p -and $p.Name -match '^node(.exe)?$' -and $p.CommandLine -like '*C:\MyPowerApp\client*'){Stop-Process -Id %%a -Force; exit 0}; exit 1" >nul 2>&1
    if not errorlevel 1 echo        Stopped project client on port %PORT_CLIENT% (PID:%%a)
)

ping 127.0.0.1 -n 2 >nul
echo        Done
echo.

:: Start server
echo  [2/3] Starting server (port %PORT_SERVER%)...
start "Server" cmd /k "cd /d %~dp0server && npm run dev"
echo        Done
echo.

:: Start client
echo  [3/3] Starting client (port %PORT_CLIENT%)...
start "Client" cmd /k "cd /d %~dp0client && npm run dev"
echo        Done
echo.

:: Open browser
echo  Waiting for server to be ready...
ping 127.0.0.1 -n 5 >nul
start http://localhost:%PORT_CLIENT%

echo.
echo  ========================================
echo    Ready! Check your browser.
echo  ========================================
echo.
echo  Server : http://localhost:%PORT_SERVER%
echo  Client : http://localhost:%PORT_CLIENT%
echo.
echo  Close the Server and Client windows to stop the app.
echo.
pause
