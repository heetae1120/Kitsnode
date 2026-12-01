@echo off
setlocal
where pwsh.exe >nul 2>nul
if errorlevel 1 goto bundled
pwsh.exe -NoProfile -File "%~dp0configure-admin-windows.ps1" %*
exit /b %errorlevel%
:bundled
set "KITS_SETUP_PWSH=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\native\powershell\pwsh.exe"
if not exist "%KITS_SETUP_PWSH%" goto missing
"%KITS_SETUP_PWSH%" -NoProfile -File "%~dp0configure-admin-windows.ps1" %*
exit /b %errorlevel%
:missing
echo PowerShell 7 is required. No configuration was changed.
exit /b 1
