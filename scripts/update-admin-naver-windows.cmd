@echo off
setlocal
set "_KITS_NAVER_PWSH=%~dp0..\..\runtime\powershell\pwsh.exe"
if not exist "%_KITS_NAVER_PWSH%" set "_KITS_NAVER_PWSH=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\native\powershell\pwsh.exe"
if not exist "%_KITS_NAVER_PWSH%" (
  echo PowerShell 7 runtime not found. No settings changed.
  exit /b 1
)
"%_KITS_NAVER_PWSH%" -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0update-admin-naver-windows.ps1" %*
exit /b %errorlevel%
