$ErrorActionPreference = 'Stop'
$installDirectory = Join-Path $env:LOCALAPPDATA 'KitsnodeAdminProgram'
$running = Get-Process -Name KitsnodeAdmin -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if ($running) {
 Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class KitsnodeWindow { [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr h, int cmd); [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h); }'
 [KitsnodeWindow]::ShowWindowAsync($running.MainWindowHandle,9) | Out-Null
 [KitsnodeWindow]::SetForegroundWindow($running.MainWindowHandle) | Out-Null
 exit
}
$pointer = Get-Content -LiteralPath (Join-Path $installDirectory 'current.json') -Raw | ConvertFrom-Json
if ($pointer.aggregateSha256 -cnotmatch '^[a-f0-9]{64}$' -or $pointer.relativeRoot -cne "releases/$($pointer.aggregateSha256)") { throw 'invalid_installed_pointer' }
$releaseDirectory = Join-Path $installDirectory $pointer.relativeRoot
$nodeExecutable = Join-Path $releaseDirectory 'runtime/node/node.exe'
& $nodeExecutable (Join-Path $releaseDirectory 'app/scripts/windows-installed-launch.mjs') --start --install-root $installDirectory --expected-sha256 $pointer.aggregateSha256
if ($LASTEXITCODE -ne 0) { Add-Type -AssemblyName PresentationFramework; [System.Windows.MessageBox]::Show('프로그램 실행 상태를 확인하지 못했습니다. 이미 실행 중인지 확인해 주세요.','키츠노드 광고 운영') | Out-Null }
