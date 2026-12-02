@echo off
setlocal
set "KITS_PWSH=%~dp0..\..\runtime\powershell\pwsh.exe"
if not exist "%KITS_PWSH%" set "KITS_PWSH=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\native\powershell\pwsh.exe"
if not exist "%KITS_PWSH%" set "KITS_PWSH=pwsh.exe"
"%KITS_PWSH%" -NoProfile -NonInteractive -File "%~dp0manage-admin-settings-windows.ps1" %*
exit /b %errorlevel%
