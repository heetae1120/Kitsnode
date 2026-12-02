@echo off
setlocal
set "KITS_MANAGED_INSTALL_PWSH=%~dp0..\..\runtime\powershell\pwsh.exe"
if exist "%KITS_MANAGED_INSTALL_PWSH%" goto run
where pwsh.exe >nul 2>nul
if errorlevel 1 goto bundled
pwsh.exe -NoProfile -File "%~dp0install-connection-authorization-windows.ps1" %*
exit /b %errorlevel%
:bundled
set "KITS_MANAGED_INSTALL_PWSH=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\native\powershell\pwsh.exe"
if not exist "%KITS_MANAGED_INSTALL_PWSH%" goto missing
"%KITS_MANAGED_INSTALL_PWSH%" -NoProfile -File "%~dp0install-connection-authorization-windows.ps1" %*
exit /b %errorlevel%
:run
"%KITS_MANAGED_INSTALL_PWSH%" -NoProfile -File "%~dp0install-connection-authorization-windows.ps1" %*
exit /b %errorlevel%
:missing
echo PowerShell 7 is required. No DB changes were made.
exit /b 1
