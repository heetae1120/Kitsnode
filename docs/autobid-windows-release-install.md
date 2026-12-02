# Windows 릴리스 설치·업데이트

`scripts/windows-release-install.mjs`는 검토한 릴리스 파일을 사용자별 프로그램 폴더에 복사하고 `current.json` 포인터를 전환한다. 기본 설치 위치는 `%LOCALAPPDATA%\KitsnodeAdminProgram`이다. 기존 `%LOCALAPPDATA%\KitsnodeAdmin`의 설정·인증서·DPAPI 자격증명은 이 도구에서 읽거나 변경하지 않는다. 실행 중인 프로그램과 활성 자동 시작 작업은 로컬 메타데이터만 확인한다. 데이터베이스 마이그레이션, 로그인, 네이버 API 요청, 자동 시작 등록·활성화, 프로그램 시작은 수행하지 않는다.

## 배포 구조와 확인

릴리스는 `release-manifest.json`과 그 파일 목록으로 구성된다. 각 상대 경로, 파일 크기, 원본 바이트의 SHA-256 및 전체 목록의 SHA-256을 검증한다. 별도 서명 도구나 코드 서명을 제공하지 않는다. 사용자는 신뢰하는 경로에서 받은 릴리스의 전체 SHA-256을 별도로 검토해야 한다. 파일과 함께 배포된 자체 해시만으로 발행자 신뢰를 증명할 수 없다.

설치 구조는 `releases/<전체 SHA-256>/` 및 `current.json`이다. 기존 버전 폴더를 덮어쓰거나 삭제하지 않는다. 고유 임시 폴더에 복사한 뒤 전체 파일을 다시 검증하고 버전 폴더로 이동한다. 원자적 파일 이름 변경으로 `current.json`을 전환한다. 전환 전 장애라면 이전 포인터를 유지한다. 최초 설치 도중 버전 복사 후 포인터 생성 전에 종료하면 `install_pointer_missing`으로 차단한다. 이때 임의로 포인터나 잠금 파일을 지우지 말고 해당 로컬 상태를 검토해야 한다.

소스 저장소, 설정 폴더, 입력 릴리스와 겹치는 설치 위치는 거부한다. 심볼릭 링크·junction·다른 실제 경로로 해석되는 상위 폴더도 거부한다. manifest 검증은 Windows 금지 경로, 대소문자 중복, 목록 외 파일과 변조를 차단한다. 설치와 실행 감독기는 동일한 `.install.lock` 배타 잠금을 사용한다. 잠금이 남은 경우 자동으로 삭제하지 않는다. 설치 도구는 자신이 만든 작업 ID의 잠금만 해제한다.

## 명령 인터페이스

다음은 사용 예시이며 실제 계정 테스트 지시를 대신하지 않는다. PowerShell에서 파일 경로와 검토한 SHA-256을 실제 값으로 바꾼다. Node.js 24 이상에서 실행한다. 압축 해제된 릴리스의 번들 Node를 사용할 수 있다.

```powershell
$release = 'C:\Downloads\KitsnodeAdmin-release'
$node = Join-Path $release 'runtime\node\node.exe'
$installer = Join-Path $release 'app\scripts\windows-release-install.mjs'
# 기본 동작은 읽기 전용 미리보기이다.
& $node $installer preview --release $release
# ready=true와 전체 SHA-256을 검토한 뒤에만 복사 및 포인터 전환한다.
$reviewedSha = '<검토한 64자리 전체 SHA-256>'
& $node $installer apply --release $release --sha256 $reviewedSha
# 현재 설치의 포인터와 파일 무결성을 확인한다.
& $node $installer current
```

`--install-root 'D:\KitsnodeAdminProgram'`으로 별도 설치 위치를 지정할 수 있다. 미리보기의 `ready=false` 및 `blockedReasons`는 실행 중 프로그램, 활성 자동 시작 또는 확인 불가 상태를 나타낸다. 적용은 모두 차단한다. 관리용 작업을 임의로 종료하거나 활성 작업을 자동 해제하지 않는다.

이전 버전으로 되돌릴 때는 현재 전체 SHA-256과 `current.json`의 `previousSha256`에 기록된 바로 이전 버전 SHA-256을 함께 검토한다.

```powershell
& $node $installer rollback --current-sha256 '<현재 전체 SHA-256>' --target-sha256 '<바로 이전 전체 SHA-256>'
```

롤백도 해당 버전의 모든 파일을 다시 검증하며 프로그램을 시작하지 않는다. 이는 프로그램 파일 롤백이다. DB 스키마나 데이터, 자격증명, 설정 값을 이전 상태로 되돌리지 않는다. 적용할 구버전의 DB·설정 호환성은 별도로 검토해야 한다.

## 자동 검증 범위

`keyword-api/src/autobid-windows-release-install.test.mjs`는 실제 DB·Auth·네이버 API 없이 임시 폴더에서 설치, 업데이트, 롤백, 원본 SQL 바이트 보존, 외부 설정 보존, 변조, 목록 외 파일, 실행·자동 시작 차단, 확인 불가 차단, 손상 포인터, 잠금 충돌, 설치 도중 실행 상태 변경, 경로 중첩·junction 거부를 검증한다. 실제 운영 폴더 설치·로그인·자동 시작 및 광고 계정 테스트는 포함하지 않는다.
