@echo off
setlocal
where pwsh.exe >nul 2>nul
if not errorlevel 1 goto system
set "KITS_RECOVERY_PWSH=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\native\powershell\pwsh.exe"
if exist "%KITS_RECOVERY_PWSH%" goto bundled
set "KITS_RECOVERY_PWSH=%~dp0..\..\runtime\powershell\pwsh.exe"
if exist "%KITS_RECOVERY_PWSH%" goto bundled
echo A trusted PowerShell 7 runtime is required. No installation lock was changed.
exit /b 1
:system
pwsh.exe -NoProfile -File "%~dp0recover-windows-install-lock.ps1" %*
exit /b %errorlevel%
:bundled
"%KITS_RECOVERY_PWSH%" -NoProfile -File "%~dp0recover-windows-install-lock.ps1" %*
exit /b %errorlevel%
