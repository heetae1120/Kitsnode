# 키츠노드 시험용 SMTP 발송 연결

인트라넷 v258의 `KITSNODE_RESET_MAIL_URL`이 호출하는 주소를 제공한다. 지정 수신자 한 명만 가능하고, 운영 발송 권한이 없는 서버에서는 실행하지 않는다. 목록 전체를 발송하는 기능이 아니다.

- 기존 HTTPS 프록시에서 정확한 POST 경로 `/kitsnode/pilot-reset-mail`만 로컬 릴레이 포트로 전달한다. 릴레이를 인터넷에 직접 바인딩하지 않는다. 프록시의 본문·헤더 로그, 요청 재시도 및 리디렉션을 꺼둔다. CORS 공개 설정을 하지 않는다.
- `KITSNODE_RESET_MAIL_SECRET`과 `KITSNODE_RESET_MAIL_PILOT_RECIPIENT`, `KITSNODE_RESET_SCREEN_URL`, `KITSNODE_SMTP_SENDER`, `KITSNODE_SMTP_HOST`, `KITSNODE_SMTP_PORT`, `KITSNODE_SMTP_USERNAME`, `KITSNODE_SMTP_PASSWORD`를 비밀값/설정으로 주입한다. 메일 비밀번호를 채팅이나 저장소에 붙여넣지 않는다. 네이버 메일을 재사용하면 `smtp.naver.com:587`의 TLS와 별도로 발급된 앱 비밀번호가 필요하다. 원래 Supabase SMTP 설정을 바꾸지 않는다.
- SMTP가 메시지를 수락했을 때만 `accepted: true`를 반환한다. 수락은 받은편지함 도착 확인이 아니며 시간 초과 후 재발송은 수신 여부를 확인한 뒤 판단한다.
- 실제 인증 변경 서버와 키츠노드 재설정 화면이 준비되기 전에는 인트라넷 발송을 활성화하지 않는다. 실제 고객 시험에서 수신, 1회 사용, 새 비밀번호 로그인 및 기존 세션 동작을 확인한다.
- 로컬 검증: `python3 -m unittest -v`. 테스트 수신 주소와 가짜 SMTP만 사용한다.

공식 참고: [네이버 메일 SMTP 설정](https://help.naver.com/service/30029/contents/21351), [Supabase 맞춤 SMTP](https://supabase.com/docs/guides/auth/auth-smtp).
