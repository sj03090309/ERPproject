# 납품

2·3차 협력사의 ERP 거래 정보를 검증 가능한 매출채권 자료로 정리해, 기업이 원하는 금융기관에 직접 제출할 수 있게 하는 무설치 로컬 우선 웹 플랫폼입니다.

## 핵심 흐름

1. 기업이 CSV/XLSX 거래자료와 원본 증빙을 기기에서 검토·암호화합니다.
2. 서버에는 당사자, 합계금액, 납품일, 만기일, 해시와 정정 관계만 기록합니다.
3. 구매기업이 MFA 계정으로 거래 사실을 확인하거나 이의를 남깁니다.
4. 공급기업이 확인·원본 해시·만기 점검을 통과한 거래만 고릅니다.
5. DOCX, CSV, 검증 JSON, SHA-256 파일 목록을 ZIP 하나로 내려받습니다.
6. 기업이 제출처와 추가 요구 서류를 확인한 뒤 직접 제출합니다.

## 제출 ZIP

- `매출채권 검토요약.docx`: 거래 요약과 확인 현황
- `거래목록.csv`: 후속 검토에 쓸 수 있는 표준 거래 목록
- `검증자료.json`: 상대방 확인, 정정 이력, 거래 해시
- `MANIFEST.json`: 각 파일의 크기와 SHA-256 해시

플랫폼은 은행 API, 은행용 계정, 수신함, 자동 전송 기능을 제공하지 않습니다. 이 묶음은 거래 사실 증빙이며 대출 승인, 현재 채권 잔액, 회수 가능성을 보증하지 않습니다.

플랫폼 관리자는 보안 상태와 현재 접근 중지된 회사만 확인합니다. 사고가 발생하면 사업자번호·사건번호로 회사를 지정하거나 진행 중인 사건을 선택해 회사·계정 접근을 중지·복구할 수 있습니다. 장부, 금액, 품목, 단가와 원본은 열람할 수 없습니다. 모든 조회·변경은 감사 체인에 남고, 호출 제한과 응답 상한(회사 20곳·계정 200명)을 적용합니다.

사건별 접근 조치 이력(최대 100건)과 지정 계정의 기존 ERP 세션 차단을 지원합니다. 계정·회사 복구 후에는 새 로그인이 필요하며, 탈취된 기존 세션의 토큰 갱신으로 접근을 되살릴 수 없습니다. 비밀번호·TOTP 변경, 고객 자료 열람·수정, 금융기관 승인 대행 권한은 제공하지 않습니다.

## 데이터 경계

| 위치 | 저장 정보 |
| --- | --- |
| 기업 기기 IndexedDB/선택 폴더 | AES-256-GCM으로 암호화한 품목, 수량, 단가, 연락처, 계약 조건, 원본 파일과 로컬 이력 |
| 서버 비공개 스키마 | 거래 당사자, 합계금액, 날짜, 해시, 확인·정정·감사 이력 |
| Supabase Auth | 로그인, MFA, 기업·구성원 식별정보 |

원본, 품목 상세, 수량, 단가와 복호화 키는 새 업무 흐름에서 서버로 보내지 않습니다. 정정과 취소는 기존 기록을 바꾸지 않고 앞선 기록을 참조하는 새 이벤트로 남깁니다.

기기를 바꾸면 계정과 서버의 최소 거래정보는 다시 조회되지만 기기 상세자료는 자동 동기화되지 않습니다. 보관함의 ‘암호화 백업’ 단일 JSON 파일 또는 회사 폴더의 암호화 목록·원본 파일을 새 기기에서 암구문으로 복구합니다. 회사 폴더 복원은 폴더 선택 또는 파일 다중 선택을 지원하며, 복호화·첨부 해시·기업 일치를 검사한 뒤 기기에 저장합니다. 기존 기기 자료를 교체할 때는 별도 백업 확인을 요구하고, 복구 직후에는 회사 폴더의 더 최신 사본을 덮어쓰지 않습니다. 암구문이나 외부 백업을 모두 잃으면 플랫폼에서 원본을 복구할 수 없습니다.

## iOS 앱

`ios/` 에 같은 서버·같은 보안 경계를 쓰는 SwiftUI 네이티브 앱이 있습니다. 로그인·MFA, 거래 확인·이의, 기기 암호화 보관함(웹 백업과 상호 복구), 출고 등록·정정, 제출 ZIP 생성을 제공합니다. 계정 생성·기업 진위확인·플랫폼 관리자 기능은 웹에서만 제공합니다. 준비·시험·제출 절차는 [ios/README.md](ios/README.md)를 참고하세요.

```sh
npm run ios:configure && npm run ios:project   # Xcode 프로젝트 생성
npm run ios:stack                              # 외부 접속 없는 로컬 iOS 시험 스택
```

## 로컬 실행과 검증

Node.js 24 이상, Go 1.27.1 이상이 필요합니다.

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

로컬 테스트 서버의 **로그인 화면 아래에 테스트 계정 목록**이 보입니다. 계정을 누르면 아이디와 비밀번호가 칸에 들어가고, 바로 Enter 로 로그인할 수 있습니다. 터미널에서 보려면:

```sh
npm run test:server:accounts
```

| 아이디 | 비밀번호 | 회사 | 역할 | 확인할 수 있는 것 |
| --- | --- | --- | --- | --- |
| `supplier@erp.test` | `REDACTED_TEST_PASSWORD` | (주)한빛정밀 | 협력사 관리자 | 납품 기록 · 증빙 · 제출 자료 |
| `staff@erp.test` | `REDACTED_TEST_PASSWORD` | (주)한빛정밀 | 협력사 담당자 | 관리자 권한 없는 담당자 화면 |
| `buyer@erp.test` | `REDACTED_TEST_PASSWORD` | 대성모빌리티(주) | 구매기업 관리자 | 받은 납품 확인 · 이의제기 |
| `bank@erp.test` | `REDACTED_TEST_PASSWORD` | 한국상생은행 | 금융기관 관리자 | 종료된 금융기관 기능이 막혀 있는지 (로그인만 됨) |

- **테스트 Supabase 프로젝트(`mjawogjncaxksgjrxput`)에만 있는 합성 계정입니다.** 운영 프로젝트에는 존재하지 않아 본서버에서는 로그인되지 않습니다.
- 목록은 로그인 화면의 테스트 서버 판정(`lib/security/local-test-server.ts`)을 통과할 때만 그려집니다. 조건은 MFA 예외와 같은 네 가지(개발 모드 · 테스트 서버 실행기 · `127.0.0.1` · 테스트 Supabase 주소)이며 운영 배포는 하나도 만족하지 않습니다. 운영 빌드의 브라우저 번들에는 계정 이메일과 비밀번호가 들어가지 않고, `next start` 로 렌더링한 로그인 화면에도 나오지 않습니다(`tests/test-accounts.test.mjs`).
- `npm run test:server:accounts` 는 `.env.migration.local` 의 테스트 DB 접속 정보만 읽고, 고정된 테스트 프로젝트가 아니면 접속하지 않습니다. 읽기 전용 트랜잭션에서 비밀번호 해시와 `seed.sql` 비밀번호의 **일치 여부만** 확인하므로, 표에 나온 계정은 지금 실제로 로그인됩니다.
- 저장된 비밀번호는 bcrypt 해시라 누구도 되돌려 읽을 수 없습니다. 그래서 목록은 `supabase/seed.sql` 의 알려진 비밀번호를 쓰며, 두 곳이 어긋나면 테스트가 실패합니다.
- 플랫폼 관리자(본인 이메일) 계정은 직접 정한 비밀번호라 목록에 없습니다. 잊었다면 로그인 화면의 "비밀번호를 잊으셨나요?"를 사용하세요.

필수 환경변수는 `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, 운영 환경의 HTTPS `NEXT_PUBLIC_SITE_URL`입니다. 앱에 DB 소유자 키나 `service_role` 키를 두지 않습니다.

## 배포

최신 DB는 `0069`까지입니다(`0063`: 관리자가 보낸 초대 목록, `0064`: 1,000건보다 오래된 거래 보기·거래 목록 CSV 내려받기 기록, `0065`: 운영자 대시보드의 쿠키 없는 방문 집계·로그인 사용자 수·서비스 공지·최근 운영자 조치, `0066`: 실시간 갱신·플랫폼 전체 긴급 중지·이메일/이상 징후 대상 조회, `0067`: 가린 회원 목록·사유를 남기는 원문 열람·계정 복구 기록, `0068`: 계정 복구 때 인증 서버 세션도 종료, `0069`: 로그인 날짜 90일 보관 정리를 앱 사용일에도 적용 — [기록](docs/admin-dashboard-2026-10-06.md)). 새 마이그레이션은 `node scripts/apply-migration.mjs test|prod NNNN_이름.sql`로 먼저 확인(적용 뒤 되돌림)하고 `--apply`로 테스트 → 운영 순서로 적용합니다. `0054`는 금융기관 계정·기존 제공 경로를 차단하고, `0055`~`0057`은 관리자 사고 대응·호출 제한·목록, `0058`은 읽기 전용 DB 활동 확인, `0059`~`0061`은 세션 재사용 차단·사건 이력·입력/동시성 검증·조회 최적화를 추가합니다. `0062`는 원래 Auth 세션 생성 시각과 서버 기록 활동으로 로그인 만료를 강제합니다. 기존 `0058` 운영 환경의 전환 순서는 [릴리스 기록](docs/release-2026-09-23.md)을 참고하세요. 운영 DB 변경 전에는 변경 범위에 맞는 백업을 확인하며, 과거 이력은 보존합니다.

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

운영 문서:

- [출시 점검표](docs/PRODUCTION_READINESS.md)
- 개인정보 처리방침 `/privacy`, 이용약관 `/terms` — 운영자·보호책임자·보관 기간 값은 `lib/legal.ts`, 보유·파기 절차는 [운영 문서](docs/security/OPERATIONS.md#개인정보-보유와-파기)
- [2026-10-05 점검과 보강 기록](docs/review-2026-10-05.md)
- [Go 보안 게이트웨이](docs/security/GO_GATEWAY.md)
- [기존 자료 이관과 정리](docs/security/MIGRATION.md)
- [운영·사고·복구 절차](docs/security/OPERATIONS.md)
- [플랫폼 관리자 권한과 생성](docs/security/PLATFORM_ADMIN.md)
- [2026-09-22 보안·최적화 검토 기록](docs/security/SECURITY_REVIEW_2026-09-22.md)
- [무설치 로컬 우선 구조](docs/security/WEB_LOCAL_FIRST.md)
- [선택형 온프레미스 배포](deploy/on-prem/README.md)
