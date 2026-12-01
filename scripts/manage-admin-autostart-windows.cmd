@echo off
setlocal
where pwsh.exe >nul 2>nul
if errorlevel 1 goto bundled
pwsh.exe -NoProfile -File "%~dp0manage-admin-autostart-windows.ps1" %*
exit /b %errorlevel%
:bundled
set "KITS_AUTOSTART_PWSH=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\native\powershell\pwsh.exe"
if not exist "%KITS_AUTOSTART_PWSH%" goto missing
"%KITS_AUTOSTART_PWSH%" -NoProfile -File "%~dp0manage-admin-autostart-windows.ps1" %*
exit /b %errorlevel%
:missing
echo PowerShell 7 is required. No startup task was changed.
exit /b 1
