@echo off
setlocal
set "_KITS_PASSWORD_PWSH=%~dp0..\..\runtime\powershell\pwsh.exe"
if not exist "%_KITS_PASSWORD_PWSH%" set "_KITS_PASSWORD_PWSH=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\native\powershell\pwsh.exe"
if not exist "%_KITS_PASSWORD_PWSH%" (
 echo PowerShell 7 runtime not found. No password changed.
 exit /b 1
)
"%_KITS_PASSWORD_PWSH%" -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0set-admin-password-windows.ps1" %*
exit /b %errorlevel%
