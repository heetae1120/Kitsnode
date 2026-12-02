# 검토한 운영 설정 적용과 복구

`manage-admin-settings-windows.cmd`의 기본 동작은 기능 OFF 설정으로 바꿀 때의 미리보기다. 설정 파일·프로그램·DB를 변경하지 않는다. 선택 가능한 프로필은 `off`, `reports`(보고·365일 이력), `budget`(정기 수집·당일 예산까지), `controls`(규칙 준비·별도 승인까지), `worker`(실행 워커 포함)다. 각 프로필은 필요한 선행 기능을 함께 선택하고 앱·서버의 수집 설정을 일치시킨다.

```powershell
scripts\manage-admin-settings-windows.cmd -Profile controls
# 미리보기의 값과 동일한 프로필로 120초 이내 적용
scripts\manage-admin-settings-windows.cmd -Action Apply -Profile controls -ReviewDigest '<검토한 digest>' -ReviewedAtMs <검토 시각>
```

`worker`는 `-EstimatePolicy naver_average_position_bid_v1`, `-DeviceBinding provider_echo` 또는 검토한 `reviewed_request_contract`, `-MaxTargets 5` 같은 명시적 정책이 필요하다. 기본 처리량은 슬롯당 5개이며, 각 대상이 10분마다 반드시 처리된다는 보장은 없다. 설정 적용은 DB의 전체 입찰 게이트·관리자 원장·규칙 승인·실행 상태를 변경하지 않고 프로그램을 시작하지 않는다. 실제 유니킴 시험 지시 전에는 운영 설정을 적용하지 않는다.

적용은 검토한 현재 두 파일의 해시와 변경 내용·시각을 다시 확인한다. 실행 중인 앱·서버, 활성 자동 시작 또는 확인 불가 상태이면 차단한다. `.operations.guard`의 Windows 파일 핸들로 설정 변경과 시작을 상호 배제한다. 이 파일의 존재가 잠금 소유권을 뜻하지 않으며 프로세스 종료 시 OS가 핸들을 해제한다. 기존 시작 도구는 공개 설정 파일의 읽기 잠금도 유지한다. DPAPI 금고·TLS 개인 키·DB·네이버 키는 읽거나 변경하지 않는다.

두 JSON을 바꾸기 전에 `.operations-change.json`에 공개 설정의 이전·다음 바이트와 작업 ID를 기록한다. 두 파일 교체 후 검증이 끝나야 기록을 제거한다. 도중 종료되면 프로그램 시작을 차단하며 자동으로 성공을 추정하거나 반복 적용하지 않는다. 공개 설정은 UUID와 publishable 키를 포함하므로 기존 보호된 설정 디렉터리 안에서만 기록을 취급한다. 결과에는 해당 값을 출력하지 않는다. 저장장치의 전원 차단 후 쓰기 보존까지 증명하는 것은 아니다.

```powershell
scripts\manage-admin-settings-windows.cmd -Action RecoveryPreview -RecoveryAction rollback
scripts\manage-admin-settings-windows.cmd -Action Recover -RecoveryAction rollback -ReviewDigest '<복구 미리보기 digest>' -ReviewedAtMs <검토 시각>
```

`finish`는 검토했던 다음 설정으로 마무리하고 `rollback`은 이전 설정으로 되돌린다. 현재 파일이 기록된 이전·다음 값 중 어느 쪽도 아니면 외부 변경으로 차단한다. 복구도 앱·서버·자동 시작이 멈춘 상태에서만 가능하다. 원장·잠금 파일을 수동 삭제할 필요가 없다. 적용 후에는 자동 시작의 공개 설정 해시를 새로 검토해야 한다.

복구 미리보기는 최종 기능 7개와 워커 모델·기기 정책·처리량을 표시한다. 유휴 상태 검사 뒤에도 검토 시각과 현재 파일 해시를 재검사하고 각 전환 직전·완료 직전까지 만료 여부를 확인한다. 서버 32 KiB·앱 8 KiB 제한은 입력·직렬화 결과·복구 대상에 모두 적용한다. 공개 JSON의 수동 편집과 동시에 사용하지 않으며, 기존 연결·형식 오류를 추정해 자동 수정하지 않는다. 해당 오류 중에도 신뢰할 수 있는 소유자 연결이 있으면 전체 게이트 Disable을 별도로 사용할 수 있다.
