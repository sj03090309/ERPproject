# 개발·운영 안내

## 로컬 실행과 검증

Node.js 24 이상, Go 1.27.5 이상이 필요합니다.

```sh
npm ci
npm test
npm run typecheck
npm run lint
npm run check:secrets
npm run build
npm run dev:full
```

브라우저 전체 흐름은 실제 Go 게이트웨이와 임시 PostgreSQL 호환 DB로 검증합니다. 외부 Supabase 프로젝트에는 접속하지 않습니다.

```sh
npx playwright install chromium webkit
npm run test:browser
NAPUM_BROWSER_ENGINE=webkit npm run test:browser
```

## 로컬 테스트 서버

로컬 테스트 서버는 외부 네트워크에 열리지 않고 `127.0.0.1`에서만 실행됩니다. 다만 브라우저 주소가 로컬이어도 Supabase가 같으면 운영 계정·고객 DB를 그대로 사용합니다. `.env.local`과 연결된 `.vercel/.env.production.local`의 Supabase 프로젝트가 같으면 로컬 웹/게이트웨이 시작을 거부합니다. 별도 검증 프로젝트와 게이트웨이 연결을 구성한 후 아래 명령을 사용하세요. 운영 URL을 로컬에서 확인할 수 없는 체크아웃에서는 자동 비교가 불가능하므로 `NAPUM_PRODUCTION_SUPABASE_URL`로 운영 프로젝트 URL을 전달하거나 시작 전 수동으로 비교하세요.

```sh
npm run test:server:start
npm run test:server:status
npm run test:server:accounts
npm run test:server:stop
```

기본 주소는 `http://127.0.0.1:3000`이며, 로그 위치는 `npm run test:server:logs`로 확인합니다. 다른 포트가 필요하면 `NAPUM_TEST_SERVER_PORT=3100 npm run test:server:start`를 사용합니다. 터미널에서 로그를 직접 보며 작업할 때는 기존 `npm run dev:full`을 사용하고 `Ctrl+C`로 종료합니다.

이 로컬 테스트 서버에서만 기존 기업 테스트 계정과 플랫폼 관리자 계정은 비밀번호 로그인 후 추가 인증을 생략합니다. 테스트 Supabase 프로젝트의 업무·관리자 함수에도 전용 예외가 필요하므로, 새로 만든 테스트 DB라면 `.env.migration.local`에 저장된 연결 정보로 `npm run test:server:mfa:apply`를 한 번 실행하세요. `npm run test:server:mfa:check`로 적용 여부를 확인할 수 있습니다. 두 명령은 테스트·운영 프로젝트를 모두 식별한 뒤 테스트 DB에만 예외를 적용하며, 운영 프로젝트는 계속 추가 인증을 요구합니다. 실제 MFA 동작은 별도의 인증 시험에서 확인해야 합니다.

### 테스트 계정

테스트 계정 비밀번호와 운영 프로젝트 주소는 저장소에 두지 않습니다. 내 컴퓨터의 `.env.local`에 `ERP_TEST_PASSWORD=<비밀번호>`를, `.env.migration.local`에 `ERP_TEST_PASSWORD`와 `NAPUM_PROD_SUPABASE_REF=<운영 프로젝트 ref 20자>`를 적어 둡니다(두 파일 모두 저장소에서 제외됨). 값이 없으면 테스트 계정 목록은 나오지 않습니다. 테스트 DB에 `supabase/seed.sql`을 적용할 때는 같은 세션에서 먼저 `set app.test_password = '<같은 비밀번호>';`를 실행합니다. iOS Debug 빌드는 Xcode 스킴의 환경 변수 `ERP_TEST_PASSWORD`로 받습니다.

로컬 테스트 서버의 로그인 화면 아래에 합성 테스트 계정 목록이 보이고, 터미널에서는 `npm run test:server:accounts`로 확인합니다. 목록은 `lib/security/local-test-server.ts`의 네 가지 조건(개발 모드 · 테스트 서버 실행기 · `127.0.0.1` · 테스트 Supabase 주소)을 모두 만족할 때만 그려지며, 운영 빌드의 브라우저 번들에는 들어가지 않습니다(`tests/test-accounts.test.mjs`). 로그인 없이 화면만 보려면 `npm run demo`를 쓰세요.

필수 환경변수는 `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, 운영 환경의 HTTPS `NEXT_PUBLIC_SITE_URL`입니다. 앱에 DB 소유자 키나 `service_role` 키를 두지 않습니다.

## 배포

최신 DB는 `0070`까지입니다(`0070`: 운영자 정지 계정을 고객 관리자가 되살리지 못하게 하고, 전체 중단 해제 때 세션을 정리하며, 초대 한도·공급자 인증 확인·권한 회수 정리 — [점검 기록](security/SECURITY_REVIEW_2026-12-15.md), `0063`: 관리자가 보낸 초대 목록, `0064`: 1,000건보다 오래된 거래 보기·거래 목록 CSV 내려받기 기록, `0065`: 운영자 대시보드의 쿠키 없는 방문 집계·로그인 사용자 수·서비스 공지·최근 운영자 조치, `0066`: 실시간 갱신·플랫폼 전체 긴급 중지·이메일/이상 징후 대상 조회, `0067`: 가린 회원 목록·사유를 남기는 원문 열람·계정 복구 기록, `0068`: 계정 복구 때 인증 서버 세션도 종료, `0069`: 로그인 날짜 90일 보관 정리를 앱 사용일에도 적용 — [기록](admin-dashboard-2026-10-06.md)). 새 마이그레이션은 `node scripts/apply-migration.mjs test|prod NNNN_이름.sql`로 먼저 확인(적용 뒤 되돌림)하고 `--apply`로 테스트 → 운영 순서로 적용합니다. `0054`는 금융기관 계정·기존 제공 경로를 차단하고, `0055`~`0057`은 관리자 사고 대응·호출 제한·목록, `0058`은 읽기 전용 DB 활동 확인, `0059`~`0061`은 세션 재사용 차단·사건 이력·입력/동시성 검증·조회 최적화를 추가합니다. `0062`는 원래 Auth 세션 생성 시각과 서버 기록 활동으로 로그인 만료를 강제합니다. 기존 `0058` 운영 환경의 전환 순서는 [릴리스 기록](release-2026-09-23.md)을 참고하세요. 운영 DB 변경 전에는 변경 범위에 맞는 백업을 확인하며, 과거 이력은 보존합니다.

로그인 수명은 일반 사용자 비활동 30분·최대 8시간, 플랫폼 관리자 비활동 15분·최대 4시간입니다. 만료 전 안내는 브라우저에서 표시하지만 접근 차단은 DB에서 판정합니다. `0062` 적용 전 로그인한 세션은 다시 로그인해야 합니다. 기존 `0061` 환경에서는 `node scripts/apply-session-lifetime.mjs test` / `prod`로 대상과 이력을 먼저 확인한 뒤 `--apply`를 붙여 순서대로 적용합니다. 이 도구는 프로젝트 주소를 고정 검증하고 변경 전 함수 정의를 `.napum-local/backups`에 비공개로 저장합니다.

```sh
npm run production:check
npm run gateway:test
```

### Supabase 무료 요금제 활동 확인 자동화

`0058`을 적용한 뒤 GitHub 저장소의 **Settings → Secrets and variables → Actions**에 아래 두 값을 넣으면, 기본 브랜치의 `Supabase database heartbeat`가 매일 한 번 DB에 읽기 전용 요청을 보냅니다.

- `SUPABASE_HEARTBEAT_URL`: `https://<project-ref>.supabase.co`
- `SUPABASE_HEARTBEAT_PUBLISHABLE_KEY`: publishable key (`service_role`·`sb_secret_` 키 금지)

즉시 확인은 아래 명령으로 합니다. 실패 시 GitHub Actions 작업이 빨갛게 표시되고, `HTTP 540`이면 Supabase Dashboard에서 **Resume project**를 누르면 됩니다.

```sh
npm run supabase:heartbeat
```

이 자동화는 회사 자료·사용자 정보·감사기록을 읽거나 쓰지 않습니다. Supabase의 무료 요금제 중지 기준은 Supabase가 결정하므로 중지 방지를 보장하지는 않습니다. GitHub의 예약 실행도 드물게 지연·누락될 수 있어, 중요한 서비스는 대시보드 경고와 수동 백업을 함께 확인합니다.
