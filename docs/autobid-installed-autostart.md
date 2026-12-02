# 설치된 버전의 Windows 로그인 자동 시작

`manage-installed-autostart-windows.cmd`는 설치된 릴리스 한 개를 검토하고 현재 사용자의 로그인 작업으로 등록한다. 기본은 읽기 전용 미리보기이며 `Install`은 **비활성 작업**만 만든다. 관리자 원장·입찰 게이트·기능 설정·Auth 세션·네이버 권한은 변경하지 않는다. 실제 로그인 이벤트, 유니킴 조회·입찰은 별도 지시 전까지 실행하지 않는다.

## 검토와 등록

기본 프로그램 위치는 `%LOCALAPPDATA%\KitsnodeAdminProgram`, 설정 위치는 `%LOCALAPPDATA%\KitsnodeAdmin`이다. 설치된 `current.json`이 정확한 릴리스를 가리켜야 하며 그 릴리스에 v2 자동 시작 도구가 포함되어 있어야 한다. 이전 배포물에 이 도구가 없으면 새 배포물을 설치·검증한 뒤 진행한다.

```powershell
scripts\manage-installed-autostart-windows.cmd
scripts\manage-installed-autostart-windows.cmd -Action Install -ManifestSha256 '<검토한 자동 시작 계획 SHA256>'
scripts\manage-installed-autostart-windows.cmd -Action Preview
```

별도 경로는 `-InstallRoot`와 `-SettingsDirectory`로 지정한다. 자동 시작 계획 SHA256은 릴리스 전체 SHA256과 다른 값이다. 계획에는 현재 사용자 SID, 프로그램·설정 위치, 릴리스 SHA256, 전체 릴리스 파일과 `current.json`, 공개 설정 두 파일, 로컬 TLS·DB CA 공개 인증서의 원본 바이트 해시를 포함한다. DPAPI 금고·개인 키·비밀번호는 읽거나 기록하지 않는다.

프로그램 파일과 공개 설정이 바뀌면 이전 계획을 활성화할 수 없다. 등록은 검토한 계획을 `settings\installed-autostart\manifest.json`에 보존하고 `registered_disabled`와 `enabled:false`를 반환해야 한다. `Enable`은 별도 단계이며 이 개발 작업에서 실제 운영 작업을 활성화하지 않았다.

```powershell
# 실제 시작을 별도로 지시한 뒤 검토하여 사용하는 형식
scripts\manage-installed-autostart-windows.cmd -Action Enable -ManifestSha256 '<검토한 자동 시작 계획 SHA256>'
scripts\manage-installed-autostart-windows.cmd -Action Disable -ManifestSha256 '<등록된 계획 SHA256>'
scripts\manage-installed-autostart-windows.cmd -Action Remove -ManifestSha256 '<등록된 계획 SHA256>'
```

## 기존 개발용 작업과의 전환

개발 폴더용 자동 시작과 설치 버전용 자동 시작은 사용자 SID로 결정한 **동일 작업 이름**을 사용한다. 따라서 두 작업을 함께 등록하지 않는다. 기존 개발용 작업이 있으면 `foreign_or_development_task`로 차단한다. 기존 도구에서 그 작업의 저장된 해시·소유자·정의를 확인해 비활성화·제거한 뒤 설치 버전의 새 계획을 검토한다. 다른 작업이나 출처를 확인하지 못한 작업을 덮어쓰지 않는다.

업데이트는 앱을 종료하고 자동 시작을 비활성화한 상태에서 수행한다. 설치 포인터 전환 후 기존 작업은 새 릴리스를 임의로 선택하지 않는다. 등록된 이전 계획의 해시로 작업을 제거하고 새 미리보기·비활성 등록·별도 활성화 순서로 진행한다. 설치된 구버전의 Node나 파일이 손상·삭제돼도 정상 관리 도구를 소스 폴더 또는 새 배포물에서 실행하면 저장된 계획의 고정 정의·SID·ACL을 검증해 이전 작업을 비활성화·제거할 수 있다. 이 경로는 구버전 Node 실행이나 최신 공개 설정 정상 여부를 요구하지 않는다.

## 로그인 시 실행 경계

작업은 현재 사용자 `InteractiveToken`·`LeastPrivilege`, 로그인 후 15초 대기, 중복 실행 무시로 고정한다. Windows 계정 비밀번호를 저장하지 않으며 로그인 전 LocalSystem 서비스로 실행하지 않는다. 작업 인수는 검토한 계획 해시와 고정된 manifest 경로를 직접 포함한다.

PowerShell 런처는 다른 코드나 Node를 실행하기 전에 계획의 고정 순서 JSON 해시를 자체 재구성하여 작업 인수의 검토 해시와 비교한다. 현재 SID와 보호된 설정·manifest ACL을 확인하고, 계획에 포함된 모든 파일을 읽기 잠금으로 유지하며 원본 해시를 확인한다. 이후 기존 설치 감독기의 독립적인 전체 릴리스 검증으로 목록 외 파일까지 검사한다. 공개 설정의 프로젝트·관리자·주소·키·인증서 결속과 로컬 TLS·DB CA의 **현재** 유효기간도 다시 확인한다. 인증서가 나중에 만료되면 예전 해시가 같아도 시작하지 않는다.

공개 설정의 `databaseCertificateSha256`은 기존 DB 연결·인증서 가져오기 도구와 동일하게 **인증서 DER 바이트**의 SHA256이다. DB CA는 단일 공개 PEM 인증서이며 Basic Constraints의 CA가 참이어야 한다. 자동 시작 계획의 `files` 해시는 이와 별도로 **PEM 파일 원본 바이트**를 고정한다. 따라서 PEM 줄바꿈만 달라져 DER 지문이 같아도 자동 시작 계획은 새로 검토해야 한다. Node 미리보기와 PowerShell 시작 검증에 같은 기준을 적용한다.

설치 버전·개발 폴더용 계획 관리 도구는 Node 자식의 표준 출력·오류를 UTF-8로 명시하여 읽는다. 한국어 Windows 경로가 포함된 JSON을 콘솔의 기본 CP949로 해석하면 정상 계획도 JSON 파싱 실패·변경 감지로 오인할 수 있기 때문이다. 콘솔이 CP949인 합성 시험에서 실제 Node 출력의 기본 reader 오류를 재현하고, 두 관리 함수의 한국어 경로·계획 지문 일치를 확인한다. 시스템·사용자 콘솔 설정을 변경하지 않는다.

검증 후 기존 설치 감독기를 사용해 공유 설정 읽기 예약, `.install.lock`, 동일 사용자 mutex, Job Object를 확보한다. 미확정 `.operations-change.json`이 있으면 차단한다. 서버·앱 수명, 초기 실패 차단, 제한된 재시작, 앱 종료·감독기 강제 종료 시 자식 정리는 기존 설치 감독기를 따른다. 시작할 기능은 검토된 공개 설정과 DB 조건을 따르며 자동 로그인이나 게이트 활성화를 하지 않는다.

관리 도구는 설정 변경기와 공유 읽기 예약을 유지하고, 등록·활성화 동안 `current.json`부터 전체 계획 파일을 다시 해시 검증하고 잠근다. 동시에 실행된 설치 관리자가 포인터를 바꾸거나 릴리스를 교체할 수 없다. 비활성화·제거는 실행 중 작업의 향후 트리거를 끄는 절차이며 이미 진행된 외부 요청을 취소하는 기능이 아니다. 실행 중인 작업은 제거하지 않는다.

마지막 검증된 시작 시도의 비밀 없는 상태는 `installed-autostart\launch-status.json`에 기록한다. 상태·고정 단계·시각만 저장한다. 실패 단계는 `manifest`, `server_preflight`, `job`, `server_launch`, `server_readiness`, `desktop_launch`, `restart_limit`으로 제한하며 원래 예외나 서버 오류 출력·자격증명은 기록하지 않는다. 로컬 TLS 상태 확인과 데스크톱 프로세스 생성 이후 `ready`를 기록한다. 이 상태는 실제 관리자 로그인·광고주 권한·광고 운영 성공을 증명하지 않는다. 계획 검증 자체가 실패하면 신뢰할 수 없는 경로에 상태를 쓰지 않는다. 남은 설치 잠금이나 미확정 입찰은 자동 해제하지 않는다.

부팅 직후 Node 시작 지연을 고려해 개별 상태 확인 자식은 최대 10초 기다린다. 릴리스 전체 해시·인증서 검사와 읽기 잠금은 유지한다. 관리자 원장이 비활성이면 광고 기능이 모두 OFF여도 서버 준비 검사는 실패한다. 정상 화면을 열기 위해 이 조건을 우회하거나 관리자·입찰 게이트를 자동 활성화하지 않는다.

## 검증 범위

재부팅 관찰은 `observe-installed-reboot-windows.ps1`의 `Invoke-KitsnodeInstalledRebootCheck`를 검토된 호스트에서 명시 호출한다. 보호된 요청 파일의 SHA256, 비활성 등록 후 조회한 관찰 작업의 정규화 XML SHA256, 설치 루트와 설정 경로를 고정해야 한다. 이 함수는 작업 등록·활성화·프로그램 실행을 하지 않는다. 준비 호스트가 별도 보호 wrapper에 해시를 기록해야 하며 XML 해시를 작업 인수 자체에 넣는 자기참조 구조를 사용하지 않는다. 관찰 작업의 실행 제한은 대기 시간(기본 600초)과 최종 정리 여유보다 길게 설정한다.

관찰 중에는 주 작업의 owner·저장 manifest·전체 작업 정의와 ACL을 반복 확인하고, 현재 부팅과 마지막 실행 이후의 상태만 인정한다. 빈 초기 상태나 인스턴스 0만으로 성공을 기록하지 않는다. `Task.State`의 대기·실행 상태도 작업 중으로 처리하고, 안정된 종료 상태 또는 실행 중 `ready`를 두 번 관찰한 후 비활성화·필요한 검증 인스턴스 종료·최종 유휴 상태를 확인한다. 만료·정의 변경·정리 실패는 `attention`이며, `ok=true`도 관찰 절차 완료의 뜻이다. `startup_blocked`이면 프로그램 시작 성공이 아니다. `normalProgramStartProven`은 계속 false로 두어 실제 로그인·광고 운영 검증과 구분한다. 기존 재부팅 관찰의 개인 임시 스크립트는 자동 재실행하거나 자동 등록하지 않는다.

`desktop-admin/test/installed-autostart-windows.test.cjs`는 합성 릴리스·임시 인증서·임시 공개 설정으로 계획과 실제 PowerShell 부트스트랩을 확인한다. 릴리스·공개 입력 잠금, 목록 외 파일, 변조된 코드의 실행 차단, TLS·DB CA 만료 차단, 동시 포인터 교체 차단, 명시적 검토·기본 비활성·개발용 작업 충돌, 구버전 Node 누락 후 비활성화·제거를 검증한다. Task Scheduler는 고유한 합성 이름의 **비활성** 작업만 등록·조회·제거한다. 실제 운영 작업 실행, Windows 로그인·재부팅, DB·Auth·네이버 요청은 이 시험에 포함하지 않는다.
