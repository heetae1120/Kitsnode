# 전체 입찰 게이트 검토·적용

관리자 활성화, 프로그램 기능 설정, 전체 DB 입찰 게이트와 상품별 규칙 시작은 별도 단계다. `manage-execution-gate-windows.cmd`의 기본 동작은 **읽기 전용 Enable 미리보기**이며 프로그램·작업자·Auth·네이버 요청을 시작하지 않는다. 현재 실제 운영 게이트는 이 작업에서 변경하지 않았다.

```powershell
scripts\manage-execution-gate-windows.cmd
scripts\manage-execution-gate-windows.cmd -Action Disable
```

출력의 `gateVersion`, `reviewDigest`, `reviewedAtMs`를 검토한 뒤에만 같은 동작을 명시적으로 적용한다.

```powershell
scripts\manage-execution-gate-windows.cmd -Action Enable -Apply `
  -GateVersion '<검토한 버전>' -ReviewDigest '<검토한 SHA256>' -ReviewedAtMs '<검토한 시각>'
```

전체 중지 적용은 위 명령에서 `-Action Disable`로 바꾸고 **Disable 미리보기에서 얻은 값**을 지정한다. Enable과 Disable 검토값을 서로 재사용할 수 없다. 검토는 120초 이내에 적용해야 하며 시계 역행·조건 변경·오래된 버전은 차단한다.

## 켜기와 끄기의 조건

Enable은 현재 15개 SQL의 원본 해시와 DB의 기존 설치·카탈로그 영수증, 지표 삭제·예산·준비 정리 일정, 지정 관리자 한 명의 정상·활성 원장, 제한된 일반 서버 계정과 별도 워커 계정을 확인한다. 기존 워커 준비 검사를 소유자 연결의 읽기 전용 `SET LOCAL ROLE` 세션에서 재사용하고 실제 적용 거래 안에서 영수증·역할·마커·권한을 다시 확인한다. 워커 RPC 호출이나 스케줄러 생성은 하지 않는다.

모든 규칙이 중지되어 있고 `claimed`, `sending`, `consumed`, `paused`, `unconfirmed` 시도가 없어야 Enable할 수 있다. 실행 중인 규칙을 자동으로 중지해 조건을 맞추지 않는다. 게이트를 켠 뒤에도 검토된 상품별 규칙 시작을 따로 지시해야 한다. 당일 예산 중지 사유·중지 날짜·설정 승인·미확정 시도는 변경하지 않는다.

Disable은 정상 관리자·설치 영수증·런타임/워커 금고가 손상됐더라도 소유자 DB 연결과 정확한 게이트 행이 확인되면 진행한다. 설정 쌍의 미확정 변경 원장이나 앱 설정 파일 부재도 전체 중지를 막지 않는다. 공개 **서버** 설정과 소유자 DPAPI 연결 주소 자체를 신뢰할 수 없거나 읽을 수 없으면 잘못된 DB의 게이트를 변경하지 않고 차단한다. 해당 경우는 별도 복구 절차가 필요하다.

게이트 변경 외에 규칙·승인·광고 데이터·자격증명·공개 설정을 쓰지 않는다. Disable은 이미 소비·전송이 승인된 PUT을 취소하거나 네이버가 받은 요청을 되돌리지 못한다. 이후 단계는 게이트를 다시 확인하므로 새 승인은 차단되지만, 실제 광고 요청의 최종 상태 확인은 별도로 필요하다.

## 거래와 권한

새 DB 구조나 추가 권한은 만들지 않는다. 현재 게이트 행의 PostgreSQL `xmin`을 짧은 검토 기간의 변경 감지 값으로 사용한다. `xmin`은 장기 업무 버전이나 영구 작업 ID가 아니며 새 미리보기마다 다시 확인한다. SHA256은 동작·현재 게이트·15개 소스·관리자 원장·금고 작업 ID·검토 시각·검사 결과에 결속된다. 결과에는 UUID·비밀번호·토큰·DB 주소를 반환하지 않는다.

적용은 자격증명 설치와 같은 advisory lock, 관리자 원장과 게이트 행 잠금 아래 검토를 다시 확인한 후 `xmin` 조건으로 게이트 한 행만 변경한다. 개별 규칙 시작이 먼저 완료됐으면 적용 시 중지 조건 재검증으로 Enable을 차단한다. 이 도구를 제한 서버·워커 역할로 실행할 수 없다. 각 서비스에 별도 제한 계정을 사용하는 원칙은 [Supabase Postgres 역할 문서](https://supabase.com/docs/guides/database/postgres/roles)를 따른다.

COMMIT 응답이 불확실하면 `gate_commit_pending`으로 반환한다. 자동 재시도·자동 반대 동작·원장 삭제를 하지 않는다. 새 미리보기로 실제 게이트 상태와 버전을 대조해 운영자가 판단한다. 게이트 행 상태만으로 이전 요청의 네이버 반영 여부를 추정하지 않는다.

## 검증

`autobid-execution-gate.test.mjs`와 `autobid-execution-gate-windows.test.mjs`는 기본 비활성, 정확 검토·시각·버전, 비밀 출력 차단, Windows 공개 설정/금고 잠금, 상속 활성화 값 제거와 미확정 설정 중 전체 중지를 검증한다. `autobid-execution-gate.postgres.test.mjs`는 일회용 localhost DB에서 기존 설치 영수증·별도 계정·Enable/Disable·ABA 변경·역할 오염·미확정 입찰·예산 중지 보존·개별 시작 경합·COMMIT 미확정을 확인한다. 실제 운영 DB·Auth·네이버·유니킴 시험은 수행하지 않는다.
