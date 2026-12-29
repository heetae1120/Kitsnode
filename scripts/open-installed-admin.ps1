$ErrorActionPreference = 'Stop'
$installDirectory = Join-Path $env:LOCALAPPDATA 'KitsnodeAdminProgram'
$pointer = Get-Content -LiteralPath (Join-Path $installDirectory 'current.json') -Raw | ConvertFrom-Json
if ($pointer.aggregateSha256 -cnotmatch '^[a-f0-9]{64}$' -or $pointer.relativeRoot -cne "releases/$($pointer.aggregateSha256)") { throw 'invalid_installed_pointer' }
$releaseDirectory = Join-Path $installDirectory $pointer.relativeRoot
$desktopExecutable = Join-Path $releaseDirectory 'desktop/KitsnodeAdmin.exe'
$running = Get-Process -Name KitsnodeAdmin -ErrorAction SilentlyContinue | Where-Object { $_.Path -ieq $desktopExecutable } | Select-Object -First 1
if ($running) {
 $request=Start-Process -FilePath $desktopExecutable -ArgumentList '--show-existing' -WindowStyle Hidden -Wait -PassThru
 if($request.ExitCode -eq 0){exit}
 if($request.ExitCode -ne 3){throw 'existing_window_request_unconfirmed'}
}
$nodeExecutable = Join-Path $releaseDirectory 'runtime/node/node.exe'
& $nodeExecutable (Join-Path $releaseDirectory 'app/scripts/windows-installed-launch.mjs') --start --install-root $installDirectory --expected-sha256 $pointer.aggregateSha256
if ($LASTEXITCODE -ne 0) {
 $code = $LASTEXITCODE
 $steps = @('설치 파일 검사','기존 서버 확인','프로세스 관리 준비','내부 서버 시작','내부 서버 응답 대기','광고 운영 화면 시작','서버 재시작 한도')
 $step = '실행 준비 또는 종료 처리'
 if ($code -ge 20 -and $code -le 26) { $step = $steps[$code - 20] }
 Add-Type -AssemblyName PresentationFramework
 [System.Windows.MessageBox]::Show("프로그램 실행 중 오류가 발생했습니다.`n확인 단계: $step (코드 $code)","키츠노드 광고 운영") | Out-Null
}
