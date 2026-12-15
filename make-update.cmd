@echo off
setlocal
set "PYTHONUTF8=1"
pushd "%~dp0" || exit /b 1
where py.exe >nul 2>nul
if errorlevel 1 (
    python -B multi-user\helm\offline\package-update.py %*
) else (
    py -3 -B multi-user\helm\offline\package-update.py %*
)
set "rc=%errorlevel%"
popd
if "%~1"=="" pause
exit /b %rc%
