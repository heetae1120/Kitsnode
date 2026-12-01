@echo off
setlocal
where pwsh.exe >nul 2>nul
if errorlevel 1 goto bundled
pwsh.exe -NoProfile -File "%~dp0activate-admin-registry-windows.ps1" %*
exit /b %errorlevel%
:bundled
set "KITS_REGISTRY_PWSH=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\native\powershell\pwsh.exe"
if not exist "%KITS_REGISTRY_PWSH%" goto missing
"%KITS_REGISTRY_PWSH%" -NoProfile -File "%~dp0activate-admin-registry-windows.ps1" %*
exit /b %errorlevel%
:missing
echo PowerShell 7 is required. No DB changes were made.
exit /b 1
