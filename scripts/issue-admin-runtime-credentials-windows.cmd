@echo off
setlocal
where pwsh.exe >nul 2>nul
if errorlevel 1 goto bundled
pwsh.exe -NoProfile -File "%~dp0issue-admin-runtime-credentials-windows.ps1" %*
exit /b %errorlevel%
:bundled
set "KITS_RUNTIME_ISSUE_PWSH=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\native\powershell\pwsh.exe"
if not exist "%KITS_RUNTIME_ISSUE_PWSH%" goto missing
"%KITS_RUNTIME_ISSUE_PWSH%" -NoProfile -File "%~dp0issue-admin-runtime-credentials-windows.ps1" %*
exit /b %errorlevel%
:missing
echo PowerShell 7 is required. No DB changes were made.
exit /b 1
