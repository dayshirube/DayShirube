@echo off
setlocal
set "BRIDGE_APP=%~dp0"
set "PYTHONUTF8=1"
if exist "%BRIDGE_APP%runtime\python.exe" goto bundled
where py.exe >nul 2>&1
if errorlevel 1 goto python
py -3 -c "import sys; sys.exit(sys.version_info < (3, 10))" >nul 2>&1
if errorlevel 1 goto python
py -3 -X utf8 "%BRIDGE_APP%tools\first_run.py" %*
goto finished

:python
where python.exe >nul 2>&1
if errorlevel 1 goto missing
python -c "import sys; sys.exit(sys.version_info < (3, 10))" >nul 2>&1
if errorlevel 1 goto missing
python -X utf8 "%BRIDGE_APP%tools\first_run.py" %*
goto finished

:bundled
"%BRIDGE_APP%runtime\python.exe" -X utf8 "%BRIDGE_APP%tools\first_run.py" %*

:finished
set "BRIDGE_EXIT=%ERRORLEVEL%"
if not "%BRIDGE_EXIT%"=="0" pause
exit /b %BRIDGE_EXIT%

:missing
echo Python 3.10 or newer is required for this ZIP.
echo Use the DayShirube Windows ZIP that includes Python, or install it from https://www.python.org/downloads/windows/
pause
exit /b 1
