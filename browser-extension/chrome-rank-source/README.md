# KITSNODE 기존 Chrome 순위 수집

이 확장은 기존 스크린샷 확장과 별개입니다. 고정 ID는 `mlanpbefbjjgmidbfecpppaoehmhacmd`, 네이티브 호스트 이름은 `com.kitsnode.chrome_rank_source`입니다. Chrome 106 이상을 사용합니다.

검토된 설치 도구가 확장 파일 네 개와 현재 사용자용 네이티브 호스트 등록을 준비한 뒤, 사용자가 해당 폴더를 Chrome 확장 관리 화면에서 로드합니다. 확장 아이콘 클릭으로 연결을 시작하며, 다시 클릭하면 연결과 확장이 만든 검색 탭을 종료합니다. 신규 설치는 첫 연결 시작이 필요합니다. 1.0.7부터 연결 의사를 저장해 앱 재실행·Chrome 시작·작업자 재생성 때 자동 재연결합니다. 수동 중지나 전용 탭 닫기는 자동 복원을 해제합니다. 앱이 없는 동안에는 검색하지 않고 로컬 native 연결만 재시도합니다. 12회 제한 없이 2·4·8·16·32·60초, 이후 최대 60초 간격으로 재시도하며, MV3 작업자 종료는 1분 알람으로 복원합니다. PC 절전이나 브라우저 스케줄링 때문에 지연될 수 있습니다.

앱이 보낸 검색어만 전용 탭 하나에 순차적으로 엽니다. 다른 탭을 열람하거나 검색하지 않습니다. PC 쇼핑검색의 정확한 광고 소재 ID와 `ad_expose_order`를 읽고 일반 상품 순위와 구분합니다. 광고 링크를 클릭하지 않습니다. 접근 제한은 그대로 반환하며, 수집 실패를 우회하지 않습니다. DOM 표시 준비만 제한 시간 동안 기다립니다.

권한은 `scripting`, `nativeMessaging`, `storage`, `alarms`와 기존 `https://search.shopping.naver.com/*`입니다. 확장 로컬 저장소에는 연결 의사 boolean 하나만 보관합니다. 쿠키·로그인 정보·탭 목록·웹 요청 권한은 없습니다. 기존 Chrome의 정상 페이지 요청에서 브라우저가 사용하는 세션과 별개로 쿠키를 읽거나 복사하지 않습니다. 원격 코드, `window.postMessage` 연결, 페이지에서 받는 명령은 없습니다.

앱 메인만 서버 인증정보와 서명 키를 가집니다. 확장에는 검색어, 로컬 요청 ID·일회 난수만 전달합니다. 네이티브 호스트는 고정 호출 origin을 확인하고 현재 사용자 전용 폴더의 endpoint로 로컬 파이프에 연결합니다. endpoint에는 파이프 주소와 연결 난수만 있고 서버 인증정보는 없습니다. Windows 설치 도구가 폴더 ACL을 현재 사용자와 SYSTEM으로 제한해야 합니다. 파일 모드 `0600`만으로 Windows ACL이 보장되는 것은 아닙니다.

파이프와 Chrome 표준 입출력은 4바이트 little-endian 길이와 UTF-8 JSON을 사용하며 메시지는 128 KiB로 제한됩니다. 요청 ID·난수·검색어·기기·지면이 현재 요청과 정확히 일치하는 응답만 앱 메인의 `ownsSnapshot` 증명을 받습니다. 완료 후 늦은 응답, 다른 요청 응답, 연결 종료, 시간 초과는 거부합니다. 소재별 최종 귀속과 서버의 일회 챌린지·현재 권한 검증은 기존 서버 경로가 담당합니다.

고정 확장 ID와 origin 확인은 같은 사용자에 의한 로컬 코드 변조나 origin 인자 위조를 절대적으로 증명·방지하지 못합니다. 공개 manifest key를 사용하는 unpacked 확장의 ID도 복제할 수 있습니다. 검토된 로컬 파일·설치 경로·사용자 계정을 신뢰하는 경계이며, HMAC는 서버 결속과 전송 무결성을 보호할 뿐 Chrome 출처의 절대적인 하드웨어 증명은 아닙니다.

합성 Chrome API, 실제 Windows named pipe, 실제 Node 표준 입출력 프로세스 검증은 완료됐습니다. 실제 Chrome 확장 설치 및 네이버 현장 수집 성공은 별도 검증이며, 이 문서는 성공을 주장하지 않습니다.

공식 API 근거: [Native messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging), [Scripting](https://developer.chrome.com/docs/extensions/reference/api/scripting), [Tabs와 권한](https://developer.chrome.com/docs/extensions/reference/api/tabs). Chrome의 최대 메시지 한도보다 작은 자체 상한을 사용합니다.

자동 재연결 근거: [알람과 지속성](https://developer.chrome.com/docs/extensions/reference/api/alarms), [MV3 작업자 수명과 저장](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle).
