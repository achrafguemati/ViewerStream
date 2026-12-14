@echo off
setlocal EnableExtensions EnableDelayedExpansion
title ViewerStream Installer

set "PLUGIN_NAME=viewerStream"
set "SCRIPT_DIR=%~dp0"
set "PLUGIN_SRC=%SCRIPT_DIR%%PLUGIN_NAME%"

if exist "%PLUGIN_SRC%\index.tsx" goto :have_plugin

echo Downloading ViewerStream...
set "BOOTSTRAP=%TEMP%\viewerstream-bootstrap"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference='Stop'; $dir=Join-Path $env:TEMP 'viewerstream-bootstrap'; if (Test-Path $dir) { Remove-Item $dir -Recurse -Force }; New-Item -ItemType Directory -Path $dir | Out-Null; $zip=Join-Path $env:TEMP 'viewerstream.zip'; Invoke-WebRequest 'https://github.com/achrafguemati/ViewerStream/archive/HEAD.zip' -OutFile $zip; Expand-Archive $zip -DestinationPath $dir -Force"
if errorlevel 1 (
    echo.
    echo Download failed. Check your internet connection and try again.
    pause
    exit /b 1
)
for /d %%D in ("%BOOTSTRAP%\*") do (
    call "%%~fD\install.bat" %*
    if errorlevel 1 exit /b 1
    exit /b 0
)
echo.
echo Could not find the downloaded files.
pause
exit /b 1

:have_plugin
echo ==========================================
echo   ViewerStream - Vencord plugin installer
echo ==========================================
echo.

if not exist "%PLUGIN_SRC%\index.tsx" (
    echo [ERROR] Could not find "%PLUGIN_SRC%\index.tsx".
    echo Extract the whole repository, then run install.bat again.
    goto :fail
)

if defined VENCORD_DIR goto :have_dir

for %%D in (
    "%USERPROFILE%\Vencord"
    "%USERPROFILE%\Documents\Vencord"
    "%USERPROFILE%\Desktop\Vencord"
    "%USERPROFILE%\Downloads\Vencord"
    "C:\Vencord"
) do (
    if not defined VENCORD_DIR if exist "%%~D\src\userplugins" set "VENCORD_DIR=%%~D"
)

if defined VENCORD_DIR (
    echo Found a Vencord source folder:
    echo   "!VENCORD_DIR!"
    set /p "CONFIRM=Use this folder? [Y/n]: "
    if /i "!CONFIRM!"=="n" set "VENCORD_DIR="
)

:have_dir
if not defined VENCORD_DIR (
    echo Enter the full path to your Vencord source folder.
    echo Example: C:\Users\you\Vencord
    set /p "VENCORD_DIR=Path: "
)

set "VENCORD_DIR=!VENCORD_DIR:"=!"

if not exist "!VENCORD_DIR!\src\userplugins" (
    echo.
    echo [ERROR] "!VENCORD_DIR!\src\userplugins" was not found.
    echo Make sure this is the Vencord source folder, not the Vencord data folder.
    goto :fail
)

if not exist "!VENCORD_DIR!\package.json" (
    echo.
    echo [ERROR] "!VENCORD_DIR!\package.json" was not found.
    echo Point the installer at the folder where you cloned the Vencord source.
    goto :fail
)

echo.
echo Installing ViewerStream into:
echo   "!VENCORD_DIR!\src\userplugins\%PLUGIN_NAME%"
xcopy "%PLUGIN_SRC%\*" "!VENCORD_DIR!\src\userplugins\%PLUGIN_NAME%\" /E /I /Y >nul
if errorlevel 1 (
    echo [ERROR] Could not copy the plugin files.
    goto :fail
)

where node >nul 2>nul
if errorlevel 1 (
    echo.
    echo Node.js was not found. Downloading a portable copy...
    set "NODE_PATH_FILE=%TEMP%\vencord-node-path.txt"
    powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\ensure-node.ps1" > "!NODE_PATH_FILE!" 2>nul
    if errorlevel 1 (
        echo [ERROR] Node.js could not be installed. Check your internet connection.
        goto :fail
    )
    set "NODE_DIR="
    set "PNPM_DIR="
    for /f "usebackq delims=" %%A in ("!NODE_PATH_FILE!") do (
        if not defined NODE_DIR (
            set "NODE_DIR=%%A"
        ) else (
            set "PNPM_DIR=%%A"
        )
    )
    del "!NODE_PATH_FILE!" >nul 2>nul
    if not defined NODE_DIR (
        echo [ERROR] Node.js could not be installed.
        goto :fail
    )
    set "PATH=!NODE_DIR!;!PNPM_DIR!;!PATH!"
)

where pnpm >nul 2>nul
if errorlevel 1 (
    where corepack >nul 2>nul
    if errorlevel 1 (
        echo.
        echo [ERROR] pnpm was not found.
        echo Install Node.js 18 or newer, then run: corepack enable
        echo Or install pnpm with: npm install -g pnpm
        goto :fail
    )
    echo.
    echo Enabling pnpm through corepack...
    call corepack enable
    where pnpm >nul 2>nul
    if errorlevel 1 (
        echo.
        echo [ERROR] pnpm is still not available.
        echo Run: corepack enable
        echo Then run this installer again.
        goto :fail
    )
)

pushd "!VENCORD_DIR!"
if not exist "node_modules" (
    echo.
    echo Installing Vencord dependencies...
    call pnpm install
    if errorlevel 1 (
        popd
        echo.
        echo [ERROR] pnpm install failed.
        goto :fail
    )
)

echo.
echo Building Vencord...
set "VENCORD_HASH=unknown"
set "VENCORD_REMOTE=Vendicated/Vencord"
call pnpm build
set "BUILD_RESULT=!ERRORLEVEL!"
popd

if not "!BUILD_RESULT!"=="0" (
    echo.
    echo [ERROR] The Vencord build failed. Scroll up for the error.
    goto :fail
)

echo.
echo Done - the plugin is installed and Vencord was rebuilt.
echo Fully quit Discord from the tray icon, reopen it, then enable
echo ViewerStream in Vencord -^> Plugins.
echo.
pause
exit /b 0

:fail
echo.
pause
exit /b 1
