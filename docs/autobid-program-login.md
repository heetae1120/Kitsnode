# 프로그램 관리자 로그인과 네이버 API

프로그램은 전용 관리자 아이디 `kitsnode`와 **프로그램 비밀번호**로 로그인한다. 네이버 검색광고 아이디·비밀번호로 로그인하는 화면이 아니다. 네이버 로그인 앱 등록은 이 운영 방식에 필요하지 않다.

프로그램 main은 보호된 공개 설정의 `administratorLogin: {id,email}`에서 아이디를 기존 Auth 계정으로 해석한다. 인증 이메일은 내부 연결값이며 사용자는 이메일을 입력할 필요가 없다. 지정 관리자 UUID·서버의 활성 관리자·정확한 세션 검증은 유지한다. 사용자 입력에 임의의 이메일 도메인을 붙이거나 아이디만으로 관리자 권한을 부여하지 않는다. 비밀번호는 저장하거나 로그에 기록하지 않는다.

네이버 광고 조회·입찰은 별도 서버 설정의 `kitsnode` 검색광고 API 라이선스·비밀키·운영 고객 ID를 사용한다. 위임받은 유니킴의 광고계정 번호와 고객 ID는 별도로 검증한다. 프로그램 로그인과 API 접근 권한을 분리하며 조회 성공이 입찰 승인으로 이어지지 않는다. [네이버 공식 안내](https://github.com/naver/searchad-apidoc/issues/1296)

## 관리자 비밀번호 최초 설정 또는 변경

기존 관리자 계정을 유지하며 비밀번호만 변경한다. 새 계정 생성이나 관리자 UUID 변경, 직접 DB 암호 수정은 하지 않는다. Supabase Auth의 지정 사용자 조회·암호 변경 API만 사용한다.

1. 프로그램을 정상 종료하고 해당 로그인 자동 시작 작업을 비활성화한다.
2. 사용 중인 Supabase 프로젝트의 **Settings → API Keys**에서 서버용 Secret key 또는 기존 `service_role` 키를 확인한다. 이 값은 비밀번호 설정에 한 번 사용하며 저장하지 않는다. 네이버 API 키나 Supabase publishable key와 구분한다.
3. PowerShell에서 아래 명령을 직접 실행한다. 기본 실행은 공개 설정만 확인하며 비밀번호를 변경하지 않는다.

```powershell
& "$env:USERPROFILE\kitsnode-autobid\scripts\set-admin-password-windows.cmd"
& "$env:USERPROFILE\kitsnode-autobid\scripts\set-admin-password-windows.cmd" -Apply
```

적용 시 `sb_secret_` 형식이면 키 종류에 `secret`, 기존 service_role JWT이면 `service_role`을 입력한다. 다음으로 관리자 키, 새 프로그램 비밀번호, 동일 비밀번호를 한 번 더 입력한다. 키와 비밀번호는 화면에 표시되지 않는다. 비밀번호는 12~72자이며 UTF-8 기준 72바이트 이하여야 한다. 채팅으로 키·비밀번호를 보내지 않는다.

성공 결과는 `ok:true`, `phase:"password_updated"`다. 결과가 `password_change_unconfirmed`이면 자동으로 반복하지 않고 실제 변경 여부를 확인한다. 도구는 프로그램을 시작하거나 자동 로그인하지 않는다. 비밀번호 설정 후 새 자동 시작 계획을 확인해 활성화하고 프로그램을 열어 `kitsnode`와 새 프로그램 비밀번호로 직접 로그인한다.

입찰 게이트·광고 기능을 활성화하거나 실제 유니킴을 조회하는 단계는 별도 사용자 지시 후 진행한다.
