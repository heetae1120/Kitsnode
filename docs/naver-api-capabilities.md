# 네이버 API로 제공할 수 있는 진단 범위

2026-12-15에 쇼핑 검색 종료와 STARTER 사용 범위를 다시 확인했다. 기타 기능 검토는 2026-10-29 기준이다.

| 목적 | 쇼핑 검색 API | 필요한 API·데이터와 구현 |
| --- | --- | --- |
| 검색 결과 상품·가격·쇼핑몰·상품 수 | 종료 | 기존 키도 2026-07-31 이후 호출할 수 없다. [STARTER 승인 자료 경로](../keyword-api/README.md#starter-시장-자료)를 사용한다. |
| 키워드 최근 30일 PC·모바일 검색량 | 미지원 | 광고 관리용 `/keywordstool`은 상품 선정과 시장 조사에 사용하지 않는다. |
| 시장 전체의 실제 평균 CPC | 미지원 | 키워드 도구 응답에는 없다. 내 광고 계정의 기간별 실제 CPC는 검색광고 통계의 `cpc` 등으로 조회하는 별도 연동이 필요하다. |
| 위치별 추정 입찰가 | 미지원 | 검색광고 `/estimate/average-position-bid/keyword`. 평균 노출 위치 통계를 이용한 추정 입찰가이며 실결제 평균 CPC가 아니다. 이번 작업에서 조회 전용으로 구현한다. |
| 자동입찰 | 미지원 | 검색광고 API는 키워드·광고그룹의 입찰가 변경 등을 제공한다. 주기 실행 서버, 예산·상한·변경 이력과 운영 규칙은 별도 개발이 필요하다. 이번 작업에서는 실제 입찰가를 변경하지 않는다. |
| 연령·성별·지역 타깃 | 미지원 | 검색광고 Target 문서에 `AGE_TARGET`, `GENDER_TARGET`, `REGIONAL_TARGET` 등의 조회·변경 정의가 있다. 모든 광고 유형에서 동일한 입찰 가중치 조정이 가능하다는 뜻은 아니므로 해당 캠페인·상품의 지원 범위를 확인해야 한다. |
| 부정검색·부정클릭 판별 | 미지원 | 쇼핑 검색 API는 개별 검색·클릭 로그나 부정 행위 판정 결과를 제공하지 않는다. 검토한 검색광고 API 문서에서도 모든 클릭의 IP와 부정 여부를 확정하는 API는 확인되지 않았다. 접근 가능한 로그·통계와 판별 규칙, 수동 검토가 필요하며 반복만으로 부정을 단정하지 않는다. |
| 자동 SEO·유입 분석 | 미지원 | 상품 원본·스토어 통계 등 추가 데이터와 분석 로직이 필요하다. 현재 종합 리포트의 SEO는 사용자가 직접 확인한 체크리스트이며 공식 네이버 점수나 자동 크롤링 결과가 아니다. |

## 공식 출처

- [네이버 쇼핑 검색 API](https://developers.naver.com/docs/serviceapi/search/shopping/shopping.md): 요청·응답 필드, 정렬, 상품 수와 상품 목록.
- [네이버 검색광고 API](https://naver.github.io/searchad-apidoc/)
- [검색광고 Estimate 정의](https://github.com/naver/searchad-apidoc/blob/gh-pages/assets/json/estimate.json): `RequestWithPosition`, `EstimateBidByPosition`.
- [검색광고 광고·타깃 정의](https://github.com/naver/searchad-apidoc/blob/gh-pages/assets/json/ncc-heroes-ncc.json): 키워드·광고그룹 수정, Target 조회·수정과 광고 유형별 제한.
- [검색광고 통계 정의](https://github.com/naver/searchad-apidoc/blob/gh-pages/assets/json/ncc-report.json): 계정 소유 광고 객체의 통계 필드.

## 진단 화면의 계산 원칙

- 공헌이익 = 판매가 − 원가 − 배송·기타 비용 − 판매 수수료.
- 100회 클릭 광고비 = 입력한 CPC × 100. 이를 **초과**하는 공헌이익을 내려면 `floor(광고비 / 개당 공헌이익) + 1`개의 판매가 필요하다. 단순 손익분기와 양의 이익을 구분한다.
- 비용과 CPC가 같거나 비용 구조가 불리하면 100회 클릭이 모두 구매로 이어져도 양의 순이익이 남지 않을 수 있다.
- 비용·CVR·CPC 가정은 사용자가 입력한다. 추정 입찰가를 CPC로 쓰는 경우 명시적으로 선택한다. 입력하지 않은 비용·실제 성과·SEO 점수·시장 평균을 임의 생성하지 않는다.
- 리포트는 현재 화면에서 계산하며 텍스트 다운로드와 인쇄/PDF 저장을 제공한다. 개인정보·재무 입력을 네이버 조회 서버에 전송하지 않는다. 서버에는 조회 키워드만 전달한다.

## 쇼핑 검색 종료와 시장 조사 범위

[네이버 공지](https://developers.naver.com/notice/article/32530)에 따르면 쇼핑 검색은 2026-07-31 종료됐고 NAVER API HUB 이관 대상에서 제외됐습니다. [검색광고팀 안내](https://github.com/naver/searchad-apidoc/issues/1532)에 따라 STARTER 시장 조사에서 광고 키워드 통계를 제외합니다. 쇼핑 인사이트의 상대 클릭 지수로 상품 목록이나 절대 검색량을 추정하지 않습니다.

## 쇼핑검색광고와 파워링크 추정가 분리

맞춤 진단은 쇼핑검색광고를 기본으로 선택합니다. 쇼핑검색광고는 검색광고 API의 `POST /npla-estimate/average-position-bid/{type}`에 소재 ID(`id`) 또는 네이버 쇼핑 상품 ID(`product`)와 기기·목표 위치를 전달해 추정합니다. 파워링크의 키워드 기반 `/estimate/average-position-bid/keyword`와 별도 경로·응답·캐시를 사용합니다. 키워드만으로 쇼핑검색광고 추정값을 만들거나 두 유형의 CPC 가정을 자동으로 공유하지 않습니다. 조회 결과는 실제 과금 CPC가 아닙니다.

공식 문서: https://naver.github.io/searchad-apidoc/
명세 원본: https://github.com/naver/searchad-apidoc/blob/gh-pages/assets/json/estimate.json
