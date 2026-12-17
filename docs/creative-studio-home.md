# 키츠노드 홈페이지

홈 경로 `/`는 `src/app/page.tsx`에서 `AgencyHome`을 렌더링한다. 화면은 첫 문구와 성장 기록, 업무 소개, 진단 선택 순서로 이어진다. `/tools/`와 `/tools/start/`의 기존 진입점은 별도로 유지한다.

## 구성

- `src/components/agency/agency-home.tsx`에서 문구, 성장 수치, 스타터와 플레이어의 진단 링크를 관리한다. 기존 제품 도면과 회원 메뉴를 재사용하며, 서비스와 정책 링크는 루트 레이아웃의 공통 하단에 있다.
- `src/components/agency/agency.css`의 `--period`가 배경 한 주기를 정한다. 저녁에서 새벽, 아침을 거쳐 30초에 걸쳐 저녁으로 돌아온다. 글자색은 고정하고 새벽 배경에만 반투명한 빛을 더한다. 움직임 줄이기가 켜져 있으면 저녁 배경을 유지한다.
- `src/components/agency/service-gallery.tsx`는 업무 선택과 사진, 설명을 같은 상태로 관리한다. 이전·다음 버튼과 좌우 스와이프를 지원한다. 사진 경로는 `NEXT_PUBLIC_BASE_PATH`를 반영한다.
- `src/components/public-categories.tsx`의 홈 메뉴는 같은 문서의 `#diagnosis`와 `#what-we-do`로 이동한다. 다른 페이지의 상단 메뉴는 기존 경로를 사용한다.

## 배포 전 확인

1. `npm test`, `PAGES_BASE_PATH=/Kitsnode npm run build`, `npm run typecheck`를 실행한다.
2. 상단 상품 진단과 진단하러 가기가 같은 선택 영역으로 이동하는지 확인한다. 선택지는 `/tools/starter/`, `/tools/player/`, `/tools/style/`로 바로 연결된다.
3. 소개의 각 항목과 이전·다음 버튼을 눌러 사진과 설명이 함께 바뀌는지 확인한다. 광고 운영에서 `/tools/?view=ad-check`로 갈 수 있어야 한다.
4. 데스크톱과 모바일에서 헤더와 본문의 대비, 배경 순환, 첫 화면과 하단 간 이동을 확인한다.
