# 고객 성과 섹션 제품 렌더 — Higgsfield 제작 지시서

메인 홈페이지의 "고객의 선택으로 증명된 성장" 섹션(`src/components/agency/home-case-study.tsx`)에 들어갈 보조배터리·무선충전기 산업디자인 렌더의 제작 지시서입니다.

## 실제 제품 외관 (2026-12-04에 받은 제품 사진 기준)
- **보조배터리**: 둥근 모서리의 콤팩트한 직사각형입니다. 정면 기준 가로:세로가 약 0.69:1입니다.
  - 위에서 약 1/5 지점에 가로 분할선이 있습니다.
  - 정면 왼쪽 위에 잔량 표시창(어두운 둥근 사각형)이 있습니다.
  - 뒷면에는 브랜드 로고가 세로로 있습니다. 렌더에는 넣지 않습니다.
- **무선충전기**: 원뿔형입니다.
  - 위쪽 약 1/3은 밝은 웜그레이 캡이고, 맨 위에 구멍이 있습니다. 캡 경계선은 오른쪽이 약간 높게 기울어 있습니다.
  - 아래는 짙은 그레이 몸체입니다.
  - 캡 경계 높이의 정면 왼쪽에 오렌지(샌드 오렌지) 원형 충전 디스크가 붙어 있습니다. 디스크 지름은 바닥 지름의 약 절반입니다.
- **현재 코드 도면**(`src/components/agency/case-study-drawing.tsx`): 위 비례를 따라 그렸습니다. 표시창 숫자와 로고는 넣지 않았습니다.

## 현재 상태
- **레퍼런스**: 실제 제품 사진 두 장(보조배터리 앞·뒷면, 무선충전기)을 받았습니다. 아트디렉션 레퍼런스 이미지와 매드업 레퍼런스는 아직 전달되지 않았습니다.
- **Higgsfield**: 이 작업 환경에 연결된 커넥터는 모델 목록과 크레딧 조회만 가능하고 생성 기능이 없습니다. 그래서 **렌더는 아직 만들지 않았습니다.**
- **지금 표시되는 화면**: 코드(SVG)로 그린 산업디자인 도면이 같은 자리에 표시됩니다. 실제 외관 비례를 따른 보조배터리 정면도·측면도와 원뿔형 무선충전기, 스톤 받침대, 오렌지 궤도선·노드로 구성됩니다.

## 적용 방법
1. **파일 저장**: 승인된 렌더를 `public/case-study/power-bank-charger.webp`로 저장합니다.
2. **빌드 시 자동 감지**: 빌드할 때 `src/app/page.tsx`가 이 파일이 있는지 확인합니다. 파일이 있으면 렌더가 도면 자리에 깔리고, 코드로 그린 제품·받침대는 숨겨집니다. 설계선과 오렌지 궤도선은 렌더 위에 그대로 남습니다. 파일을 넣고 다시 빌드하기만 하면 되고, 코드는 수정하지 않아도 됩니다.
3. **파일 규격**:
   - 1920×1382 이상(가로 1000 : 세로 720 비율)
   - 배경 `#0c0c0f`, 가장자리 10%는 같은 블랙으로 자연스럽게 페이드
   - WebP 품질 80, 500KB 이하
4. **구도**: 제품은 화면 중앙에서 약간 오른쪽, 받침대 윗면은 세로 78% 지점에 두면 코드의 설계선·궤도선과 맞습니다.

## 권장 모델과 순서
- **시안**: `gpt_image_2_6`(Higgsfield 기본 이미지 모델, 제품 사진·편집용), `quality: medium`, `resolution: 1k`, `16:9`. 레퍼런스(`image_references`)로 제품 사진 두 장을 넣고, 아트디렉션 레퍼런스가 있으면 함께 넣습니다. 2~4장으로 구도·소재·비례만 검증합니다.
- **최종**: 채택한 시안만 `quality: high`, `resolution: 2k`로 다시 만듭니다.
- 4k와 `max` 품질은 쓰지 않습니다. 웹 섹션에는 과하고 크레딧만 늘어납니다.

## 프롬프트
Ultra-premium industrial design visualization of a portable power bank and a cone-shaped wireless charger, presented as a sophisticated consumer electronics brand case study.
Use the attached reference image as the primary art direction reference. Preserve its mature industrial design aesthetic, realistic product proportions, refined composition, charcoal-black environment, warm ivory product materials, and restrained orange accents.
Reproduce the two products exactly as in the attached product photographs: a compact rounded-rectangle power bank (front about 0.69 : 1) with a horizontal parting line one fifth from the top and a small dark display window at the upper left, matte ivory finish, minimal realistic charging port; and a cone-shaped wireless charger with a warm light-grey cap over its upper third (a small opening at the top), a dark graphite body, and a sand-orange circular charging disc mounted on its front-left at the cap line. The power bank stands upright, slightly angled, beside the charger.
Both products rest on a dark architectural concrete pedestal with refined surface texture.
Surround the products with extremely thin technical drawing lines, orthographic outlines, front and side elevation silhouettes, geometric construction lines, and understated engineering callouts without numerical specifications.
Combine photorealistic high-end product rendering with minimalist industrial design blueprints.
Use controlled cinematic studio lighting, soft directional highlights, deep shadows, realistic material response, and a subtle burnt-orange rim light.
A thin orange orbital curve and small connection nodes visually connect the products and technical drawings, representing the KITSNODE brand concept of connection.
Sophisticated editorial composition, premium creative studio aesthetic, precise geometry, restrained typography-free design, architectural minimalism, realistic material finishes, strong visual hierarchy, generous negative space.
The products must feel mature, commercially credible, and professionally engineered. They must never resemble toys, mascots, clay models, or generic 3D icons.
Designed for a premium Korean brand strategy and technology website.
Wide horizontal composition, 16:9 aspect ratio, high-resolution website hero asset.
No embedded text, no generated logos, no sales figures, no arbitrary technical specifications, no certification marks.

**Negative**: Toy-like products, clay rendering, cute 3D illustrations, cartoon electronics, childish proportions, plastic toys, mascot design, exaggerated rounded shapes, generic 3D icons, playful pastel colors, cheap product mockups, glossy artificial plastic, low-poly models, game assets, cyberpunk, neon lighting, excessive glow, unrealistic reflections, distorted USB ports, changed product shapes, extra buttons, display digits, fake product logos, random text, fake technical specifications, cluttered blueprint graphics, excessive decorative elements, e-commerce thumbnail photography.

## 검수 기준
- **스타일**: 장난감·클레이·캐릭터 느낌이 조금이라도 있으면 쓰지 않습니다. 이 항목이 최우선입니다.
- **제품 외형**: 보조배터리 비례·분할선·표시창, 충전기의 원뿔·캡·오렌지 디스크 위치가 제품 사진과 같아야 합니다.
- **사양 표기 금지**: 레퍼런스에 있던 치수와 기술 사양을 그대로 쓰지 않습니다. 확인된 제품 정보가 아니기 때문입니다.
- **콘셉트 비주얼**: 실제 모델이 확정되기 전까지는 브랜드 사례를 상징하는 콘셉트 비주얼로만 씁니다. 페이지에도 그렇게 표기돼 있습니다.
