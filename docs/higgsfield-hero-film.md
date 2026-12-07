# 24 HOURS 히어로 필름 — Higgsfield 제작 지시서

> **폐기됨 (2026-12-07).** 도시·해·달 구성은 제거되었습니다. 현재 히어로(20:00 → 02:00 → 09:00, 빛과 타이포그래피)는 [`docs/hero-24h/README.md`](hero-24h/README.md)를 참고하세요.

이 문서는 메인 히어로(`src/components/agency/agency-home.tsx`)에 넣을 도시 영상의 제작 지시서입니다.

**현재 상태**
- Higgsfield 연결 상태는 이 저장소 작업 환경에서 확인했습니다. plus 플랜, 333.5 크레딧이며 모델 목록 조회까지 가능합니다.
- 연결된 커넥터에는 영상 생성 기능이 없어 **영상은 아직 생성하지 않았습니다.**
- 지금 히어로는 코드로 그린 하루의 흐름으로 동작합니다. 구성 요소는 하늘색 변화, 해와 달 구체, 창문 불빛이 켜지고 꺼지는 도시 실루엣, 차량 불빛, HTML 시계입니다.
- 아래 장면이 완성되면 도시 실루엣 레이어(`.kn-city`) 자리에 영상을 얹을 수 있습니다.

## 공통 규칙
- **텍스트·숫자·로고 금지**: 영상 안에 텍스트, 로고, 시계 숫자를 넣지 않습니다. 시계와 문구는 HTML로 그립니다.
- **길이와 무음**: 장면당 4–5초로 만듭니다. 오디오는 끕니다(`generate_audio: false` / `sound: off`).
- **색**: 블랙과 뉴트럴이 중심입니다. 오렌지는 도시 조명에만 제한적으로 씁니다.
- **구도**:
  - 화면 왼쪽 위(시계 자리)와 아래 1/3(문구 자리)에 여백을 둡니다.
  - 모바일용 9:16 크롭은 중앙 세로 띠에서 피사체가 살아 있어야 합니다.
- **카메라**: 장면마다 다르게 씁니다(와이드, 탑뷰, 트래킹, 디테일).
- **Negative**:
  - generic corporate stock footage, excessive CGI, cyberpunk, neon lighting
  - artificial-looking humans, distorted architecture, oversaturated colors, exaggerated lens flares
  - random camera movements, embedded text, generated logos, unrealistic time-lapse effects

## 비용 순서
1. **초안**: `seedance_2_5`로 `draft: true` 480p, 16:9 초안을 장면별 1개씩 만들어 구도·움직임·색만 검증합니다. 초안은 7일 안에 같은 job으로 최종 해상도로 확정할 수 있어 재생성 비용이 들지 않습니다.
2. **최종**: 채택한 장면만 `cinematic_studio_3_0` 1080p로 다시 만들거나, Seedance 초안을 1080p로 확정합니다.
3. **모바일**: 16:9 최종본을 크롭해서 씁니다. 크롭이 어색한 장면만 9:16으로 따로 만듭니다.

## 장면
| # | 파일명 (16:9 / 9:16) | 시계 | 메시지 |
|---|---|---|---|
| 01 | `hero-film/scene-01-midnight.mp4` / `-m.mp4` | 00:00 | 당신이 잠든 순간에도, |
| 02 | `hero-film/scene-02-morning.mp4` / `-m.mp4` | 06:00 | 누군가는 상품을 검색하고, |
| 03 | `hero-film/scene-03-discovery.mp4` / `-m.mp4` | 12:00 | 새로운 브랜드를 발견합니다. |
| 04 | `hero-film/scene-04-connection.mp4` / `-m.mp4` | 18:00 | 발견되는 시간은 멈추지 않습니다. |
| 05 | `hero-film/scene-05-continuous.mp4` / `-m.mp4` | 24:00 | 24시간, 가능성을 분석합니다. |

파일은 `public/hero-film/`에 둡니다. 각 파일의 포스터 이미지(첫 프레임 webp)도 같은 이름으로 함께 둡니다.

### SCENE 01 — 00:00 Midnight (와이드, 아주 느린 푸시인)
A premium cinematic commercial film of a modern metropolis at midnight, illuminated windows, quiet urban streets, subtle movement of vehicles, deep shadows, sophisticated architectural composition, realistic atmosphere, controlled cinematic camera movement, dark neutral color palette, understated luxury. Wide establishing shot, slow push-in, negative space in the upper left and the lower third. No text, no logos, no signage legible.

### SCENE 02 — 06:00 Morning (항공 탑뷰, 슬로 드리프트)
Cinematic aerial footage of a contemporary city awakening at dawn, soft morning light moving across modern architecture, early commuters, restrained warm highlights, atmospheric realism, elegant camera movement, premium editorial commercial film aesthetic. Top-down aerial drift, calm pace, clean negative space in the lower third. No text, no logos.

### SCENE 03 — 12:00 Discovery (트래킹, 눈높이)
Dynamic cinematic footage of a busy contemporary commercial district during daytime, people naturally moving through urban spaces, storefronts, architectural details, subtle tracking shots, authentic consumer environment, sophisticated framing, realistic lighting, premium brand campaign aesthetic. Eye-level lateral tracking shot, shallow depth of field on storefront details, unreadable signage. No text, no logos.

### SCENE 04 — 18:00 Connection (디테일 → 미디엄, 모션 블러)
Cinematic blue-hour footage of an active modern city, flowing traffic, warm interior lighting contrasting with cool architectural tones, people passing commercial spaces, elegant motion blur, controlled camera movement, premium urban visual storytelling. Medium shot from a low angle, gentle rack focus from passing traffic to lit interiors. No text, no logos.

### SCENE 05 — 24:00 Continuous (하이앵글, 풀백, 루프)
A cinematic elevated view of a modern city at night, continuous movement of lights and traffic, sophisticated architectural geometry, subtle camera pullback, deep black tones, restrained warm orange highlights, seamless looping commercial film ending. High-angle pullback; the last frame should match the first frame of Scene 01 in tone so the day can loop. No text, no logos.

## 적용 위치
- **컨테이너**: `.kn-hero-stage` 안, `CityLine` 바로 앞에 `<video muted playsinline preload="metadata">` 5개를 겹쳐 둡니다.
- **재생 장면 선택**: `use-agency-motion.ts`가 계산하는 `scene`(0–4, 스크롤 위치 기준)에 해당하는 영상만 재생합니다. 나머지는 정지하고 숨깁니다. 장면 전환은 0.6–0.8초 크로스페이드로 합니다.
- **모션 감소와 절전 모드**: `prefers-reduced-motion`과 `Save-Data`에서는 영상을 불러오지 않습니다. 포스터 이미지나 지금의 코드 그래픽을 그대로 보여줍니다.
- **가독성**: 문구 대비를 위해 영상 위에 기존 하늘색 변수(`--kn-hero-bg`)로 30–45% 비네트를 얹습니다.
- **용량**: 1080p H.264, 장면당 1.5MB 이하(약 2.5Mbps, 5초)를 목표로 합니다. 모바일에는 720p 버전을 씁니다.
