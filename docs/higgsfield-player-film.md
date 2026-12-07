# PLAYER 인트로 필름 — Higgsfield 제작 메모

`/tools/player/` 인트로(`src/components/player/player-intro.tsx`)의 필름 자리에 들어갈 영상 메모입니다.

**현재 상태 (2026-12-07)**
- 전체 Higgsfield 커넥터로 **생성해 적용했습니다.**
  - 모델: Seedance 2.5 (`auto` 기본 모델), 720p, 16:9, 8초, 오디오 없음. 56크레딧이 들었고 28크레딧이 캐시백으로 돌아왔습니다.
  - 작업 ID: `0b9a72ed-63b4-480f-99be-b7e54a450916`
  - 원본(1280×720, 약 1.6MB)을 H.264·무음·faststart로 다시 인코딩해 `public/player-media/player.mp4`(약 650KB)로 넣고, 첫 프레임으로 `player.webp` 포스터를 만들었습니다.
- 장면: 리넨 테이블 위 도자기 컵 하나 → 두 손이 크라프트 상자를 준비 → 화면이 넓어지며 쌓인 배송 포장과 선반의 여러 색 컵 라인업이 드러납니다.
  - 프레임을 확인한 결과 텍스트·숫자·로고·얼굴은 보이지 않습니다.
  - 컵이 상자 안에 실제로 들어가는 장면은 없습니다.
- 사용한 프롬프트:

```text
Natural-light live-action product film, ivory and warm neutral tones, soft daylight from a window, shallow depth of field, slow steady camera dolly. One continuous shot centered in frame: a single plain unbranded ceramic product sits on an ivory linen table; the camera slowly pulls back to reveal it being placed into a simple kraft paper box, then a neat lineup of several matching products in soft neutral colours on a wooden shelf, then wrapped parcels stacked and ready for shipping, ending on a calm minimal shop display shelf with the products arranged. Hands only, no faces. No text, no letters, no numbers, no logos, no labels, no charts, no money. Realistic, quiet, premium, editorial, seamless loop feeling.
```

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
- [x] 실제로 생성한 파일만 `public/player-media/`에 둡니다.
- [x] 1440px과 390px 화면에서 인트로 CTA가 보이고 눌리는지 확인했습니다. 동작 감소 설정에서는 영상 소스 없이 포스터만 보입니다.
- [x] 영상 대체 텍스트(`aria-label`)가 실제 장면과 맞는지 확인합니다.
