# 광고주 어드민 웹 (로컬 개발)

키츠노드와 별도로 분리된 어드민 Supabase Auth 및 회사별 API를 사용하는 개발용 화면이다. 현재 실제 운영 서비스가 아니며 기존 Sites 미리보기와는 별개다. 실제 회원가입과 광고주 데이터 연결에 사용하지 않는다.

```sh
npm ci
npm run advertiser-admin:build
cp advertiser-admin-web/config.example.js advertiser-admin-web/config.js
# config.js에 시험용 로컬 Supabase Auth의 공개 URL/키와 로컬 API URL을 설정한다.
python3 -m http.server 4178 --bind 127.0.0.1 --directory advertiser-admin-web
```

로그인과 회원가입은 키츠노드와 별도로 분리된 어드민 Supabase Auth를 사용한다. 동일 이메일이나 UUID만으로 두 계정을 연결하지 않는다. 로그인만으로 회사 데이터 권한을 부여하지 않는다. `config.js`는 공개값만 담으며 Git에서 제외된다. 비밀번호나 서비스 역할 키, 비밀키를 넣지 않는다. 위 예시의 플레이스홀더 상태에서는 입력이 잠긴다. 백엔드 설정과 사용 가능 범위는 [서버 설명](../advertiser-admin-server/README.md)을 따른다. 브라우저 Auth 세션은 현재 메모리에만 보관되므로 새로고침하면 다시 로그인해야 한다. 이메일 확인 중 초대가 사라지면 원래 링크를 다시 연다.

광고 데이터 화면은 `/ad-connections`, `/ad-performance` 계약을 사용하지만 **로컬 API에 아직 마운트되지 않았다.** 계정 신청은 승인 대기로만 저장하며 자동 권한을 부여하지 않는다. 운영 전에는 승인 절차, 기존 자동입찰 연결의 소유·위임 검증, 원본 지문, 배포 인프라 및 종단 간 보안 검증이 필요하다.
