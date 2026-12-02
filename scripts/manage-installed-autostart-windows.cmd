@echo off
setlocal
set "KITS_INSTALLED_PWSH=%~dp0..\..\runtime\powershell\pwsh.exe"
if exist "%KITS_INSTALLED_PWSH%" goto launch
where pwsh.exe >nul 2>nul
if not errorlevel 1 goto system
set "KITS_INSTALLED_PWSH=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\native\powershell\pwsh.exe"
if not exist "%KITS_INSTALLED_PWSH%" goto missing
:launch
"%KITS_INSTALLED_PWSH%" -NoProfile -File "%~dp0manage-installed-autostart-windows.ps1" %*
exit /b %errorlevel%
:system
pwsh.exe -NoProfile -File "%~dp0manage-installed-autostart-windows.ps1" %*
exit /b %errorlevel%
:missing
echo PowerShell 7 is required. No startup task was changed.
exit /b 1
