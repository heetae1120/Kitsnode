@echo off
setlocal
where pwsh.exe >nul 2>nul
if errorlevel 1 goto bundled
pwsh.exe -NoProfile -File "%~dp0update-admin-database-windows.ps1" %*
exit /b %errorlevel%
:bundled
set "KITS_DB_UPDATE_PWSH=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\native\powershell\pwsh.exe"
if not exist "%KITS_DB_UPDATE_PWSH%" goto missing
"%KITS_DB_UPDATE_PWSH%" -NoProfile -File "%~dp0update-admin-database-windows.ps1" %*
exit /b %errorlevel%
:missing
echo PowerShell 7 is required. No settings were changed.
exit /b 1
