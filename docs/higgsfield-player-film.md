# PLAYER 인트로 필름 — Higgsfield 제작 메모

`/tools/player/` 인트로(`src/components/player/player-intro.tsx`)의 필름 자리에 들어갈 영상 메모입니다.

**현재 상태 (2026-12-07)**
- 이 작업 환경의 Higgsfield 커넥터는 **읽기 전용**입니다. 모델 목록과 크레딧(plus 플랜, 318.5)은 조회되지만 생성·업로드는 할 수 없습니다.
- 그래서 **PLAYER 영상은 생성하지 않았습니다.**
- 영상이 없는 동안에는 기존 실사 사진 `public/about-gallery/product-packaging.webp`를 임시 비주얼로 씁니다.
- 생성하려면 전체 Higgsfield 커넥터가 필요합니다: https://higgsfield.ai/mcp?tab=claude

## 교체 방법
1. 영상 두 파일을 넣습니다.
   - `public/player-media/player.mp4`: H.264, 무음, 16:9, 1920×1080 이하, 6–8초 루프, 4MB 안팎
   - `public/player-media/player.webp`: 첫 프레임 포스터
2. 다시 빌드하면 됩니다. `src/app/tools/player/page.tsx`가 빌드할 때 두 파일이 있는지 확인하고 사진을 영상으로 바꿉니다.
3. 동작 감소 설정(`prefers-reduced-motion`)에서는 영상 소스를 읽지 않고 포스터만 보여 줍니다.

## 방향
- **주제**: 한 상품이 사업과 브랜드로 넓어지는 과정입니다.
  - 상품 하나에서 시작해 패키지, 여러 상품 구성, 배송 준비, 브랜드 진열 순서로 장면이 이어집니다.
- **톤**: STARTER 인트로 필름과 같은 아이보리·뉴트럴 톤입니다. 자연광 실사로 촬영한 느낌을 냅니다.
- **금지**: 영상 안의 텍스트·숫자·로고·차트, 성장 그래프나 돈을 직접 보여 주는 은유, 과장된 CGI, 인물 얼굴 클로즈업.
- **구도**: 필름은 왼쪽 칸(데스크톱)과 카피 아래(모바일, 16:9)에 놓입니다. 피사체는 중앙에 둡니다.

## 확인 항목
- [ ] 실제로 생성한 파일만 `public/player-media/`에 둡니다.
- [ ] 1440px과 390px 화면에서 인트로 CTA가 영상보다 먼저 보이고 눌리는지 확인합니다.
- [ ] 영상 대체 텍스트(`aria-label`)가 실제 장면과 맞는지 확인합니다.
