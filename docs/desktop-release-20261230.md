# 자동입찰 Windows 프로그램 정리 · 2026-12-30

운영 설치본의 release-manifest.json 집계 SHA-256은 `ed6aa788f4270915929d9c60633322100e933b4d90746e3057a7827d15a91cec`이다. 설치본 검증은 Windows 실행 미리보기에서 수행했다. 사용자 설정, 인증·예약 원장, 입찰 이력, Chrome 프로필과 운영 보고 자료는 정리 범위에서 제외했다.

- [예약·상품·입찰 편집과 PC 알림](weekly-reservation-20261230.md)
- 관리자 프로그램: 로그인 세션 복구, 자동입찰 상품 합산 조회, 광고계정 비즈머니 원 단위 표시, 예약 미리보기와 예약 해제, 월간 보기, 대표 키워드와 입찰 설정 통합, 고정 작업 표시줄.
- 서버 세션 알림: 별도 PC 서버의 변경분은 scripts/reviewed-patches/rui-session-20261230 경로에 저장한다. 설치 기록과 실제 알림용 연결 정보는 PC 서버에만 둔다.
- 확인: 운영 UI 번들과 소스 재빌드 일치, 시간표·로그인·카탈로그·예약 등 143건 및 PC 서버 세션 알림 모의 테스트 4건 통과. 기존 설치 경로 1개와 이전 버전 보관·작업 폴더 101개, 배포용 압축본 5개를 정리했다. 자동 시작 대상, 바로가기, Chrome 네이티브 연결 경로를 대조했다. 점검 시 앱은 종료 상태이고 실제 입찰을 송신하지 않았다.

## 소스와 배포본 구분

프로그램 버전은 앱이 참조하는 current.json의 해시로 판정한다. 저장소의 개발용 package.json과 설치용 package.json은 용도가 다르다. 앱 번들은 desktop-admin/build-ui.cjs로 생성하며 설치 패키지와 생성 번들은 Git에 올리지 않는다.

운영본 기준 커밋 다음의 로컬 후속 변경은 쇼핑광고 수집 판정과 Windows 복구·업데이트 도구를 보존한다. 아래 파일을 다시 배포하기 전에는 설치본과 구분해서 확인한다.
- browser-extension/shopping-capture/ad-rank-page.mjs
- desktop-admin/shopping-rank-page.mjs
- scripts/recover-windows-install-lock.ps1
- scripts/update-chrome-rank-extension-windows.ps1
