@echo off
setlocal
where pwsh.exe >nul 2>nul
if errorlevel 1 goto bundled
pwsh.exe -NoProfile -File "%~dp0import-admin-db-certificate-windows.ps1" %*
exit /b %errorlevel%
:bundled
set "KITS_DB_CA_PWSH=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\native\powershell\pwsh.exe"
if not exist "%KITS_DB_CA_PWSH%" goto missing
"%KITS_DB_CA_PWSH%" -NoProfile -File "%~dp0import-admin-db-certificate-windows.ps1" %*
exit /b %errorlevel%
:missing
echo PowerShell 7 is required. No settings were changed.
exit /b 1
