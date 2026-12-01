# 검색광고 성과 조회와 수집 경계

`keyword-api/src/autobid-performance-reader.mjs`는 주입한 전송기로만 동작하는 서버 전용 읽기 어댑터다. 기본값은 비활성이며 가져오기·생성만으로 네이버 요청·타이머·DB 저장·입찰을 수행하지 않는다. 실제 로그인·위임·유니킴 계정 조회는 검증하지 않았다.

## 공식 명세 확인

2026-12-02에 네이버 공식 저장소의 [Report API 명세](https://raw.githubusercontent.com/naver/searchad-apidoc/gh-pages/assets/json/ncc-report.json), [Java 통계 호출 예제](https://github.com/naver/searchad-apidoc/blob/master/java-sample/src/main/java/com/naver/searchad/api/rest/Stats.java), [통계 FAQ](https://github.com/naver/searchad-apidoc/wiki/FAQ-stat)를 확인했다.

- 공개 호출은 `GET https://api.searchad.naver.com/stats`다. 공식 예제의 `/stats` 경로를 사용하며, Swagger에 보이는 내부 개발 호스트·`/api` 접두어는 사용하지 않는다.
- 하나의 `ids`와 `timeIncrement=allDays`로 대상 ID가 포함된 요약 응답을 받는다. 날짜는 KST 기준 `timeRange`의 since/until을 같은 하루로 고정한다.
- `impCnt`는 노출수, `clkCnt`는 클릭수, `salesAmt`는 VAT 포함 총비용이다. `salesAmt`를 매출로 표시하거나 다시 1.1배하지 않는다.
- 시간별 조회는 `breakdown=hh24`다. 공식 담당자는 breakdown 요청의 최근 7일 제공 범위를 안내했다. 어댑터는 오늘을 포함한 7일 안의 하루만 요청한다. 이 요청 제한은 해당 계정의 실제 데이터 제공·완료 여부를 증명하지 않는다. [담당자 답변](https://github.com/naver/searchad-apidoc/issues/1212)
- BreakdownStat 명세에 있는 `purchaseCcnt`·`purchaseConvAmt`가 실제 해당 행에 있을 때만 구매 전환 관측값으로 취급한다. 누락된 구매 금액은 null이다. 일반 `ccnt`·`convAmt`로 대체하지 않는다. 이는 광고 매체의 구매 전환 금액이며 주문 원장·정산 매출과 동일하다는 뜻이 아니다.

## 일별 예산과 시간별 보고서 구분

`readDaily({targetId,date})`와 `readHourly({targetId,date})`는 별도 요청이다. 일별 결과에는 관측된 노출·클릭·비용만 있고 매출은 null이다. 시간별 행에는 공급자가 명시한 시간과 지표만 있다. 누락 시간·빈 응답은 0으로 채우지 않는다. 현재 날짜의 미래 시간에 공급자가 채운 행도 관측으로 내보내지 않는다.

응답의 `observedAtMs`는 프로그램이 응답을 받은 시점이다. `compTm`·`cycleBaseTm`은 형식이 맞는 원본 메타데이터만 보존한다. 명세가 cycleBaseTm을 제공 가능한 최신 시점으로 설명하더라도, 그것만으로 특정 상품의 당일 시작부터 해당 시각까지 완전한 비용 집계를 증명하지 않는다.

모든 성공 결과는 다음 상태를 유지한다.

```text
coverage: unverified
dataThroughMs: null
budgetEligible: false
```

24개 행이 있거나 비용이 0이어도 이 상태를 바꾸지 않는다. 따라서 현재 실행 저장소의 `recordSpend`가 요구하는 `day_start_to_data_through` 증명으로 직접 변환할 수 없다. 별도의 검증된 집계 범위·최종성 근거가 생기기 전까지 실제 예산 판정이나 입찰 실행을 연결하지 않는다.

## 호출·보고서·계획 계약

활성화한 생성자에는 운영 계정의 라이선스·비밀키와 **이미 권한 검증한 대상 광고주의 고객 ID**를 제공한다. 어댑터는 그 고객 ID로 서명하고 요청당 한 상품/키워드만 조회한다. 외부 서비스는 관리자·세션·위임·상품 계층을 호출 전후에 별도로 확인해야 한다. 조회 성공을 소유권이나 쓰기 권한으로 간주하지 않는다.

`toHourlyObservations(result,expectedBinding)`은 고객 ID·대상 ID·날짜가 정확히 같은 시간별 결과만 기존 `makeAdminHourlyReport` 입력으로 바꾼다. 잘못된 바인딩은 null이며, 빈 결과는 빈 배열이다. 보고서 계산은 기존 함수를 재사용한다. `toPerformanceCollectionRecord`는 `planHourlyCollection`에 넣을 재조회 메타데이터만 만든다. 수집 성공은 완전한 하루·확정 매출의 의미가 아니다.

정규 날짜·대상 형식·숫자 범위를 엄격히 확인하고, 중복 시간·다른 대상/고객/날짜·잘못된 응답은 거절한다. GET 이외 메서드, 리디렉션, 자동 재시도는 제공하지 않는다. 요청과 본문 읽기를 함께 최대 8초·128KiB로 제한하며 원본 오류·키·응답 전문을 반환하지 않는다. 테스트는 합성 응답과 기존 순수 보고서/계획 함수만 사용한다.
