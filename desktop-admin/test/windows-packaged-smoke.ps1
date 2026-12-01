# Isolated smoke test: only launch and close the packaged, unconnected review UI.
# It does not install, register autostart, read credentials, or contact an API.
$ErrorActionPreference = 'Stop'
$exe = Join-Path $PSScriptRoot '..\dist\KitsnodeAdmin-win32-x64\KitsnodeAdmin.exe'
if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) {
  throw 'Packaged executable not found. Run npm run build:win first.'
}
$exe = (Resolve-Path -LiteralPath $exe).Path
$launched = $null
try {
  $launched = Start-Process -FilePath $exe -PassThru
  $deadline = [DateTime]::UtcNow.AddSeconds(30)
  $windowFound = $false
  while ([DateTime]::UtcNow -lt $deadline) {
    $launched.Refresh()
    if ($launched.HasExited) { throw "The packaged app exited before showing its window (exit $($launched.ExitCode))." }
    if ($launched.MainWindowHandle -ne [IntPtr]::Zero) { $windowFound = $true; break }
    Start-Sleep -Milliseconds 200
  }
  if (-not $windowFound) { throw 'The packaged app did not show a window within 30 seconds.' }
  Write-Host 'PASS: packaged app opened a window.'
  if (-not $launched.CloseMainWindow()) { throw 'The packaged app did not accept the window close request.' }
  if (-not $launched.WaitForExit(15000)) { throw 'The packaged app did not exit within 15 seconds after its window closed.' }
  if ($launched.ExitCode -ne 0) { throw "The packaged app exited with code $($launched.ExitCode)." }
  Write-Host 'PASS: packaged app exited cleanly after its window closed.'
} finally {
  # On failure, stop only the exact process created by this test.
  if ($null -ne $launched) {
    $launched.Refresh()
    if (-not $launched.HasExited) {
      $launched.Kill()
      $launched.WaitForExit()
    }
    $launched.Dispose()
  }
}
