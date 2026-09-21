# 플랫폼 관리자 계정

플랫폼 관리자는 고객사 관리자가 아니다. 별도 Auth 계정이며 회사 테넌트에 가입할 수 없다.
MFA를 통과한 뒤에도 가입 기업 수, 활성 사용자 수, 보안 이벤트 수 같은 익명 집계만 본다.
회사명, 사업자번호, 사용자 이메일, 장부, 원본, 암호문, 복호화 키를 조회하는 권한은 없다.

## 최초 1회 생성

1. `0050_platform_admin_email_invite.sql`까지 운영 DB 마이그레이션을 적용한다.
2. 운영자 로컬 터미널에서 아래 환경변수를 현재 프로세스에만 설정한다.
3. `npm run admin:bootstrap`을 한 번 실행한다. 이 명령은 Supabase의 초대 메일을 정확히 한 번 발송한다.
4. 수신자가 초대 메일을 열어 비밀번호를 직접 설정한다. 메일 확인 전에는 관리자 화면과 고객사 가입 모두 사용할 수 없다.
5. 비밀번호 설정 뒤 첫 로그인에서 인증 앱(TOTP)을 등록한다.
6. 환경변수를 지우고 터미널 기록 및 비밀관리 정책을 점검한다.

필요한 환경변수:

- `SUPABASE_URL`: 운영 Supabase 프로젝트 URL
- `SUPABASE_SERVICE_ROLE_KEY`: 최초 생성 작업에만 쓰는 service-role 키
- `PLATFORM_ADMIN_EMAIL`: 별도 플랫폼 관리자 이메일
- `PLATFORM_ADMIN_NAME`: 관리자 화면 표시 이름
- `PLATFORM_ADMIN_INVITE_REDIRECT_URL`: 운영 서비스의 `https://서비스도메인/auth/confirm?next=/reset-password`

service-role 키를 명령행 인자로 넘기지 않는다. 셸 히스토리, 저장소, `.env.local`,
Vercel/Next.js 런타임 환경에 남기지 않는다. 이 스크립트는 기존 계정에 초대를 중복 발송하지 않으며,
새 초대 계정을 만든 뒤 DB 권한 등록이 실패하면 그 실행에서 만든 계정을 정리한다. 초대 링크는
`/auth/confirm?next=/reset-password` 이외의 경로로 보낼 수 없다.

## 권한 해제

긴급 중지는 DB 소유자 또는 별도 운영 절차로 `app.platform_admins.is_active`를 `false`로 바꾼다.
비활성 계정을 부트스트랩 스크립트가 자동으로 재활성화하지 않는다. Auth 세션 폐기와 TOTP 초기화는
Supabase 운영 콘솔의 별도 승인 절차로 수행한다.
