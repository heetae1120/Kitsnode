# Windows 배포·업데이트

이 경로는 Windows x64 사용자별 설치를 위한 것이다. 프로그램 파일과 기존 `%LOCALAPPDATA%\KitsnodeAdmin` 설정·DPAPI 금고를 분리한다. 설치와 업데이트는 로그인, DB 마이그레이션, 관리자 활성화, 자동 시작 등록 또는 입찰을 수행하지 않는다. 실제 유니킴 테스트는 사용자 별도 지시를 기다린다.

후속 개발의 현재 설치 검증 릴리스는 `windows-x64-KpreU8`, SHA256 `81304a2a332df3d7e14e9777478ff23a6a28e00c6e33e4b6c59cce0fb3bcc4ee`다. 설치된 자동 시작·설정 적용·잠금 복구·실제 Windows 업데이트/롤백 및 한글 CP949·중첩 호출·재부팅 관찰 보완은 [최신 검증 기록](autobid-windows-operations-verification.md)을 따른다. 아래 초기 배포 기록의 `AiUQ7e`와 재부팅 전 `QD9KVH`는 이전 버전이다.

## 배포 구성

릴리스는 `app/` 서버·운영 코드와 필요한 운영 의존성, `desktop/` 패키징된 Electron 앱, `runtime/node/`, `runtime/powershell/`, `release-manifest.json`으로 구성한다. 개발 의존성 전체나 작업 폴더를 통째로 복사하지 않는다. 설정, `.env`, 인증서·개인 키, DPAPI 금고, 과거 빌드와 시험 자료를 배포하지 않는다.

manifest는 상대 경로·바이트 수·각 파일 SHA256과 전체 목록 digest를 포함한다. 검토한 digest는 배포물을 전달할 때 별도로 보관한다. 해시 검증은 코드 서명을 대신하지 않으며, 현재 설치 파일을 서명된 설치 관리자로 설명하지 않는다. 버전·의존성·SQL 목록 메타데이터는 참고 정보이며 실행 무결성의 기준은 고정된 진입 경로와 검토한 파일 목록 digest다. 기존 DB에 적용한 SQL은 작업 폴더의 원본 바이트를 보존한다. 과거 SQL의 줄바꿈을 정규화하거나 Git archive에서 다시 만들면 설치 영수증과 다른 해시가 생길 수 있다.

빌드에는 검증된 Node 24와 PowerShell 7의 로컬 경로를 각각 `KITS_RELEASE_NODE`, `KITS_RELEASE_PWSH`로 지정한 후 `node scripts/release-build.mjs`를 실행한다. 결과는 저장소의 `dist/releases/` 아래 새 디렉터리에 생성하며 기존 빌드를 덮어쓰지 않는다. 배포 런타임과 서버 운영 의존성을 함께 포함한다. 초기 DB 설치·관리자 활성화·인증 원장 복구·개발용 자동 시작 관리 명령은 기존 소스 폴더에서 수행하는 별도 절차다.

`scripts/verify-windows-release.mjs <릴리스 절대 경로> <검토한 SHA256>`는 목록 무결성을 검사하고, 배포된 Node로 **설정 없는 서버**가 비활성 종료하는지 확인한다. `KITS_PLAYWRIGHT_PATH`에 준비된 검증 도구를 지정해야 하며 패키징된 앱의 비연결 화면·메뉴 전환·종료도 확인한다. 이 검증은 실제 서버 설정이나 광고 계정을 주입하지 않는다.

## 설치와 전환 경계

설치 엔진의 기본 동작은 미리보기다. 적용에는 검토한 SHA256을 명시해야 한다. 각 버전을 `releases/<SHA256>/`에 보관하고 검증 후 `current.json` 포인터를 전환한다. 기존 버전을 덮어쓰거나 설정·비밀 파일을 옮기지 않는다. 되돌리기도 정확한 현재 버전과 검증된 이전 버전을 지정해야 한다.

```powershell
node scripts/windows-release-install.mjs preview --release "릴리스 절대 경로"
node scripts/windows-release-install.mjs apply --release "릴리스 절대 경로" --sha256 "검토한 SHA256"
node scripts/windows-release-install.mjs current
node scripts/windows-release-install.mjs rollback --current-sha256 "현재 SHA256" --target-sha256 "이전 SHA256"
```

기본 설치 위치는 `%LOCALAPPDATA%\KitsnodeAdminProgram`이며 `--install-root`로 별도 위치를 지정할 수 있다. 위 적용·되돌리기는 프로그램 파일만 전환하며 자동으로 앱을 실행하지 않는다.

번들 Node만으로 명령을 실행하는 예와 설치 중단 상태의 경계는 [상세 설치 절차](autobid-windows-release-install.md)를 따른다.

실행 중인 앱·서버, 활성 자동 시작 작업, 불명확한 프로세스 점검 또는 설치 잠금이 있으면 적용을 차단한다. 종료 여부를 추측해 프로세스를 강제 종료하지 않는다. 비정상 종료 뒤 남은 설치 잠금은 자동 삭제하지 않는다. 실패가 확인되지 않은 전환을 반복 적용하지 않고 현재 포인터와 릴리스 목록을 대조한다.

## 실행 경계

설치된 실행 도구 역시 기본 미리보기와 명시적 시작을 분리한다. 시작 시 검토한 릴리스의 런타임·DLL·앱·서버 코드를 다시 검증하고, 기존 설정 디렉터리의 제한 런타임 자격증명을 사용한다. 같은 사용자에게 속한 Job Object로 자식 수명을 묶는다. 앱 종료 시 감독한 서버도 종료하며 다른 서버를 찾아 종료하지 않는다.

```powershell
node scripts/windows-installed-launch.mjs
# 실제 테스트 지시 후 검토한 버전에 한해 사용
node scripts/windows-installed-launch.mjs --start --expected-sha256 "검토한 SHA256"
```

프로그램 파일의 되돌리기는 DB 스키마 되돌리기를 의미하지 않는다. 새 버전의 DB 구조가 필요하면 기존의 별도 설치·준비 점검 절차를 거쳐야 한다. 실제 관리자 로그인, 네이버 위임 권한·API 응답, Windows 로그인·정전 후 복구 검증은 별도 단계다.

## 2026-12-02 초기 배포 검증 기록

최종 검증 릴리스는 `dist/releases/windows-x64-AiUQ7e`, 전체 SHA256은 `7b6c008fe49c1561a27becff7c778107c4a60109908abc903ef0d440dc377de1`이다. 파일 933개, 운영 의존성 23개, 목록 합계 714,591,617바이트다. SQL 15개는 현재 적용 원본과 바이트 단위로 일치했다. 배포 Node의 비활성 서버, 배포 PowerShell의 운영 모듈·C# 컴파일, 비연결 Electron 화면·메뉴 전환·종료를 검증했다. 배포 PowerShell로 합성 설치 감독기의 잠금 전달과 앱 종료 후 자식 정리도 확인했다.

전체 오프라인 시험은 672 통과·0 실패·97 건너뜀(총 769), 별도 빌더 시험은 5개 통과했다. 설치 엔진 13개, 실행·장애 복구 9개, 운영 설정 보고서 8개는 전체 오프라인 시험에 포함한다. 초기 동시 시험에서 같은 사용자 mutex 경합이 발생해 해당 시험을 단독 재검증한 뒤 전체 시험을 다시 실행했고 최종 실패는 0개다. 타입 검사도 통과했다. 실제 933개 파일을 별도 임시 설치 폴더에 적용한 뒤 포인터·전체 파일 무결성·외부 설정 보존을 확인하고 임시 폴더를 정리했다. 이 시험은 합성 유휴 호스트 검사를 주입했으며 운영 폴더를 변경하거나 프로그램을 시작하지 않았다.

앞서 생성한 `windows-x64-fYKlzf`는 PowerShell 모듈 정책과 C# 참조 DLL이 부족했던 미완성 산출물이므로 배포하지 않는다. 최종 릴리스는 고정된 런타임 설정과 필요한 참조 DLL을 포함하며 사용자·시스템 실행 정책을 변경하지 않는다. 실제 운영 폴더 설치·로그인·유니킴 검증은 수행하지 않았다.
