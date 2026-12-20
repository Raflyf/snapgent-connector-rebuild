@echo off
setlocal enabledelayedexpansion
chcp 65001 >nul
title SnapgentV4 Bridge (Rust)
cd /d "%~dp0"

if not exist "%~dp0logs" mkdir "%~dp0logs" >nul 2>nul

if not exist "%~dp0bridge.exe" goto :need_build
if not exist "%~dp0vscode_mcp.exe" goto :need_build
if not exist "%~dp0extension\dist\manifest.json" goto :need_build
goto :binaries_ready

:need_build
echo.
echo   Prebuilt binaries or extension\dist not found.
where cargo >nul 2>nul
if errorlevel 1 goto :missing_toolchain
where node >nul 2>nul
if errorlevel 1 goto :missing_toolchain
echo   Running build-all.ps1 for first-time setup...
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0build-all.ps1"
if errorlevel 1 (
    echo.
    echo   ERROR: First-time build failed.
    pause
    exit /b 1
)
goto :binaries_ready

:missing_toolchain
echo   ERROR: Missing bridge.exe / vscode_mcp.exe / extension\dist.
echo   Install Rust (rustup.rs) + Node.js, or download the prebuilt Windows ZIP from GitHub Releases.
echo.
pause
exit /b 1

:binaries_ready

echo.
echo   Configuring MCP servers...
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup-config.ps1"
if errorlevel 1 (
    echo.
    echo   ERROR: Failed to configure MCP servers.
    pause
    exit /b 1
)

set "OLDPID="
for /f "tokens=5" %%a in ('netstat -aon ^| findstr /C:":17613 " ^| findstr LISTENING 2^>nul') do (
    set "OLDPID=%%a"
)
if defined OLDPID (
    tasklist /FI "PID eq !OLDPID!" /FO CSV /NH 2>nul | findstr /I "bridge.exe" >nul
    if not errorlevel 1 (
        echo   Replacing previous bridge ^(pid !OLDPID!^) on port 17613...
        taskkill /F /T /PID !OLDPID! >nul 2>nul
        timeout /t 1 /nobreak >nul
    ) else (
        echo.
        echo   WARNING: Port 17613 is already in use by another process ^(pid !OLDPID!^), not bridge.exe.
        echo   Stop that process or set ZS_BRIDGE_PORT to another port before launching.
        echo.
        pause
        exit /b 1
    )
)

echo.
echo   +--------------------------------------------------+
echo   ^| SnapgentV4 Rust Bridge is running.               ^|
echo   ^| Keep this window open while using the extension. ^|
echo   ^| Live view: http://127.0.0.1:17614/               ^|
echo   +--------------------------------------------------+
echo.

"%~dp0bridge.exe"
set "BRIDGE_EXIT=%errorlevel%"
if not "%BRIDGE_EXIT%"=="0" (
    echo   Bridge exited with code %BRIDGE_EXIT%.
    pause
)
exit /b %BRIDGE_EXIT%
