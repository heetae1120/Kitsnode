@echo off
setlocal
set "KITS_REVIEW_PWSH=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\native\powershell\pwsh.exe"
if not exist "%KITS_REVIEW_PWSH%" set "KITS_REVIEW_PWSH=pwsh.exe"
"%KITS_REVIEW_PWSH%" -NoProfile -NonInteractive -File "%~dp0review-uncertain-attempts-windows.ps1" %*
exit /b %errorlevel%
