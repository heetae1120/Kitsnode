# 관리자 원장 활성화 도구

현재 독립 자동입찰 프로젝트의 설치·일반 런타임 DB 계정 구성을 확인했고, 관리자 활성화는 **읽기 전용 미리보기만** 수행했다. 실제 관리자 원장 `ready`와 입찰 gate는 계속 OFF다. 실제 Auth 로그인·유니킴 조회·입찰 테스트도 실행하지 않았다.

2026-12-02 재부팅 진단에서 지표 저장 확장 설치 후 정상 `performance_days` 권한이 기존 기본 검사에 의해 거부되는 불일치를 수정했다. 테이블 이름만으로 허용하지 않고 기존 지표 저장 설치 검증기의 원본 SQL·설치 영수증·카탈로그·ACL·정책·트리거 검사가 모두 통과할 때만 SELECT·INSERT·UPDATE를 인정한다. 삭제·게이트 변경·Auth 테이블 추가 조회 권한 등은 계속 거부한다. 단위 5개와 독립 PostgreSQL 6개 시험을 통과했고, 실제 프로젝트의 변경 없는 미리보기에서도 6개 조건이 모두 통과했다. 실제 관리자 활성화는 수행하지 않았으며 버전은 0, 입찰 gate는 OFF다.

## 기본 실행은 미리보기

```powershell
& "$env:USERPROFILE\kitsnode-autobid\scripts\activate-admin-registry-windows.cmd"
```

이 명령은 DB를 읽기 전용으로 확인하고 다음 결과만 출력한다.

- 설치한 standalone 프로필과 현재 6개 소스의 정확한 manifest 일치 여부
- 보호 목록에 설정된 관리자 UUID 한 명만 있는지와 해당 Auth 사용자의 정상 상태
- 활성 DPAPI 금고의 작업 ID와 런타임 역할 marker·속성·제한된 권한의 일치 여부
- 관리자 원장과 입찰 gate가 모두 OFF인지
- 검토용 `registryVersion`과 `manifestDigest`

비밀번호·토큰·UUID·회원 데이터는 결과에 출력하지 않는다. Windows 부모는 기존 금고의 exclusive lease를 유지하며 `pending.clixml`이나 미확정 자격증명이 있으면 DB 처리 전에 중단한다. 미리보기는 서버·Auth 세션·네이버 요청·실행기를 시작하지 않는다.

## 명시적 활성화는 별도 지시 때

아래는 구현된 별도 단계의 형식이다. **현재 단계에서 실행하지 않는다.** 미리보기 결과를 검토하고 사용자가 활성화를 지시했을 때 그 결과의 버전과 digest를 정확히 지정한다.

```powershell
& "$env:USERPROFILE\kitsnode-autobid\scripts\activate-admin-registry-windows.cmd" `
  -Activate -ExpectedVersion "검토한 버전" -ManifestDigest "검토한 digest"
```

활성화는 같은 트랜잭션에서 관리자 원장·보호 목록·Auth 사용자·설치 프로필·입찰 gate를 잠그고 최신 상태를 다시 확인한다. 검토한 버전이나 manifest가 달라졌거나, 관리자 철회·정지·삭제, 다른 보호 대상 추가, 런타임 권한 변경, 입찰 gate ON이면 진행하지 않는다.

성공 시 **관리자 원장의 `ready=true`와 `version+1`만** 반영한다. 관리자 목록·사용자 메타데이터·비밀번호·Auth 세션·네이버 권한·실행 gate는 변경하지 않는다. 기존 다른 세션을 일괄 로그아웃하지 않는다. 관리자 활성화와 실제 광고 테스트·자동입찰 시작은 서로 다른 단계다. 보고서 기능도 기본 비활성 상태를 유지한다.

## 실패와 미확정 결과

검토 조건 불일치는 `blocked`, 실행 전 또는 거래 실패는 `failed`로 반환하고 반영하지 않는다. COMMIT 응답이 불확실하면 `activation_commit_pending`으로 남기며 자동 재시도하거나 성공/실패를 추정해 되돌리지 않는다. DB의 현재 원장 버전·readiness와 검토한 결과를 별도로 대조한 후 다음 작업을 정한다.

이 도구에는 자동 비활성화·관리자 교체·자격증명 회전 기능을 넣지 않았다. 해당 변경은 별도 범위로 설계·검증해야 한다. 서버 감시 소스 역시 OS 서비스로 설치되지 않았으며 이 도구가 자동 시작을 등록하지 않는다.
