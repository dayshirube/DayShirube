@echo off
setlocal DisableDelayedExpansion
title DayShirube (WSL) Setup
echo DayShirube for Ubuntu 24.04 on Windows 11 x64 with WSL 2 and WSLg
echo This will install Ubuntu dependencies and create a separate WSL shortcut.
echo Open README.txt for instructions. Press Ctrl+C to cancel.
echo.
"%SystemRoot%\System32\wsl.exe" --list --verbose
if not "%errorlevel%"=="0" goto fail
echo.
echo Press Enter for the default distribution, or type its name (e.g. Ubuntu-24.04).
set "DS_WSL_DISTRO="
set /p "DS_WSL_DISTRO=Ubuntu distribution: "
if not defined DS_WSL_DISTRO goto default
set DS_WSL_DISTRO | "%SystemRoot%\System32\findstr.exe" /r /x "DS_WSL_DISTRO=[a-zA-Z0-9][a-zA-Z0-9._-]*" >nul
if not "%errorlevel%"=="0" goto fail
set "DS_FOLDER=%~dp0."
setlocal EnableDelayedExpansion
"%SystemRoot%\System32\wsl.exe" -d !DS_WSL_DISTRO! --cd "!DS_FOLDER!" --exec /bin/bash ./install.sh
goto result
:default
"%SystemRoot%\System32\wsl.exe" --cd "%~dp0." --exec /bin/bash ./install.sh
:result
if not "%errorlevel%"=="0" goto fail
echo Open DayShirube (WSL) on your desktop.
pause
exit /b 0
:fail
echo Setup failed. See README.txt and the message above.
pause
exit /b 1
