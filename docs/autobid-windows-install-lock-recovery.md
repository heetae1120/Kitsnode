# Windows 설치·실행 잠금 복구

설치·업데이트와 설치된 앱의 감독기는 같은 `.install.lock`을 사용한다. 정상 종료 시 자신이 만든 잠금을 정리하지만 프로세스 강제 종료·전원 장애 뒤에는 파일이 남아 새 실행을 차단할 수 있다. 파일 나이·기록된 PID·Windows 부팅 시각만으로 기존 작업이 끝났다고 추정하지 않는다.

`recover-windows-install-lock.cmd`는 기본 **미리보기**다. DB·DPAPI·Auth·네이버에 접근하거나 프로그램·예약 작업을 시작하지 않는다. 현재 설치의 `current.json`과 릴리스 전체 무결성을 검증하며, 설정·설치 포인터·버전 폴더·미확정 광고 요청을 변경하지 않는다.

```powershell
scripts\recover-windows-install-lock.cmd
```

다른 설치 위치라면 `-InstallRoot '<절대 경로>' -SettingsDirectory '<설정 절대 경로>'`를 함께 지정한다. `ready_to_recover` 응답의 해시·시각을 검토한 뒤 **120초 이내**에 같은 위치를 지정하여 적용한다.

```powershell
scripts\recover-windows-install-lock.cmd -Apply `
  -ReviewDigest '<검토한 SHA256>' -ReviewedAtMs '<검토한 시각>'
```

`recovered`는 검토한 오래된 설치 잠금만 해제했다는 뜻이다. 실행 준비 완료·로그인 성공·입찰 결과 확정을 의미하지 않는다. 잠금이 없으면 `no_lock_present`, 설치 상태를 검증하지 않았음을 `installationVerified:false`로 표시한다. 자동으로 앱을 시작하거나 미확정 입찰을 재전송하지 않는다.

## 실제 소유권 확인

복구 중 기존 감독기와 동일한 현재 사용자 mutex·named Job Object를 확보한다. 기존 감독기나 해당 Job Object가 살아 있으면 차단하며, 그 프로세스나 자식을 종료하지 않는다. 별도로 Win32 `CreateFile`을 읽기·DELETE 권한, 공유를 허용하지 않는 방식으로 연다. 기존 Node 쓰기 핸들, 감독기 읽기 핸들 또는 DELETE 공유를 허용한 외부 읽기 핸들이 있어도 이 요청은 실패한다. 따라서 검토한 핸들 삭제 후 외부 읽기 핸들 때문에 경로가 삭제 대기 상태로 남는 일을 막는다. 기록된 PID가 현재 다른 살아 있는 프로세스와 같아도 해제 여부의 근거로 사용하지 않는다.

모든 부모 경로의 junction·reparse point, 잠금의 소유자·정규 파일·단일 링크·크기를 확인한다. 알려진 JSON 형식인 설치 작업 `{schemaVersion,pid,operationId}` 또는 실행 작업 `{schemaVersion,pid,nonce,purpose:'launch'}`만 허용한다. 원본 잠금 바이트·포인터 바이트·선택한 릴리스 해시·현재 사용자·설치/설정 경로·검토 시각을 SHA256으로 결속한다. 적용 시 다시 검사하고 검증한 **동일 핸들**에 `FileDispositionInfo`를 설정하여 삭제한다. 검증 뒤 파일 경로를 다시 찾아 삭제하지 않는다. 핸들을 유지하는 동안 교체·쓰기·경로 삭제도 차단한다.

설치 루트의 바탕화면 바로가기용 `open-admin.ps1`, `KitsnodeAdmin.ico`와 날짜가 붙은 이전 `.install.lock.stale-YYYYMMDD-HHMMSS.bak`는 각각 정규 파일임을 검사하고 보존한다.

이 공유·삭제 방식은 [Microsoft CreateFileW](https://learn.microsoft.com/en-us/windows/win32/api/fileapi/nf-fileapi-createfilew) 및 [SetFileInformationByHandle](https://learn.microsoft.com/en-us/windows/win32/api/fileapi/nf-fileapi-setfileinformationbyhandle)의 계약을 따른다. 입력 잠금 내용이나 원본 시스템 오류, PID·nonce·사용자 SID는 결과에 출력하지 않는다.

로컬 프로세스 메타데이터에서 관리자 앱·서버·감독기가 실행 중이거나 Kitsnode 자동 시작 작업이 활성·실행·대기 상태이면 차단한다. 후보 Node/Electron/PowerShell 프로세스의 명령·실행 경로 또는 작업 상태를 확인할 수 없는 경우도 차단한다. 실제 프로그램을 임의로 강제 종료하거나 예약 작업을 자동 해제하지 않는다.

## 자동으로 처리하지 않는 상태

- 빈 파일·부분 기록·알 수 없는 잠금 형식·다른 소유자·여러 hard link
- `current.json` 부재·손상, 현재 릴리스의 파일 변조·누락
- `.staging-*`, 미확정 `.current-*` 등 일부만 남은 설치 작업
- 오래된 검토, 시계 역행, 검사 중 상태 변경, 기존 파일 핸들·Job Object 충돌

특히 이전 버전의 직접 실행 감독기가 남긴 **0바이트 잠금**은 출처를 추정해 삭제하지 않는다. 새 직접 실행은 자식을 만들기 전에 알려진 nonce JSON과 flush를 기록한다. 새 코드에서도 잠금 기록이 완료되기 전 전원 장애가 발생한 부분 기록은 별도 점검 대상이다. 최초 설치 중 포인터 생성 전에 끝난 상태도 이 도구가 임의로 포인터를 만들거나 스테이징 파일을 정리하지 않는다.

적용 응답이 불확실하면 `recovery_change_unconfirmed`로 표시하고 자동 재시도하지 않는다. 현재 설치·잠금 상태를 새 미리보기로 확인한다. 이 복구는 광고 PUT의 최종 반영 여부나 Auth 원장을 해제하는 절차와 별개다. 실제 재부팅·전원 차단·Windows 로그인 검증은 별도 작업이며 이 도구가 PC를 재부팅하지 않는다.

## 검증 범위

`desktop-admin/test/windows-install-lock-recovery.test.cjs`는 실제 Windows 파일 핸들·mutex·Job Object와 합성 로컬 프로그램을 사용한다. 정확한 검토와 오염/기간 만료 거부, Node 쓰기·PowerShell 읽기 핸들 차단, 기존 Job 자식 보존, 교체/쓰기/삭제 경합 차단, 잘못된 설치·잠금·호스트 상태 거부를 확인한다. 실제 감독기 소스의 합성 서버·앱을 강제 종료한 뒤 flush된 잠금 기록, 자식 종료, 검토 복구와 정상 재실행·잠금 정리까지 확인한다. 실제 계정·DB·예약 작업 변경·재부팅은 하지 않는다.
