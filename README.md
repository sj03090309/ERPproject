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

플랫폼 관리자는 평상시 보안 상태만 관리합니다. 사고가 발생하면 정확한 사업자번호와 사건번호로 한 회사만 지정해 회사 전체 또는 특정 계정의 접근을 중지·복구할 수 있습니다. 이 과정에서도 장부, 금액, 품목, 단가와 원본은 열람할 수 없고 모든 조회·변경이 감사 체인에 남습니다. 관리자 조회·변경은 계정별 속도 제한을 적용하며, 한 번의 조회에서 계정 개인정보는 최대 200건만 반환합니다.

## 데이터 경계

| 위치 | 저장 정보 |
| --- | --- |
| 기업 기기 IndexedDB/선택 폴더 | AES-256-GCM으로 암호화한 품목, 수량, 단가, 연락처, 계약 조건, 원본 파일과 로컬 이력 |
| 서버 비공개 스키마 | 거래 당사자, 합계금액, 날짜, 해시, 확인·정정·감사 이력 |
| Supabase Auth | 로그인, MFA, 기업·구성원 식별정보 |

원본, 품목 상세, 수량, 단가와 복호화 키는 새 업무 흐름에서 서버로 보내지 않습니다. 정정과 취소는 기존 기록을 바꾸지 않고 앞선 기록을 참조하는 새 이벤트로 남깁니다.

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

로컬 테스트 서버는 외부 네트워크에 열리지 않고 `127.0.0.1`에서만 실행됩니다. 시작·중지·상태 확인은 아래 명령만 사용하면 됩니다.

```sh
npm run test:server:start
npm run test:server:status
npm run test:server:stop
```

기본 주소는 `http://127.0.0.1:3000`이며, 로그 위치는 `npm run test:server:logs`로 확인합니다. 다른 포트가 필요하면 `NAPUM_TEST_SERVER_PORT=3100 npm run test:server:start`를 사용합니다. 터미널에서 로그를 직접 보며 작업할 때는 기존 `npm run dev:full`을 사용하고 `Ctrl+C`로 종료합니다.

필수 환경변수는 `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, 운영 환경의 HTTPS `NEXT_PUBLIC_SITE_URL`입니다. 앱에 DB 소유자 키나 `service_role` 키를 두지 않습니다.

## 배포

기존 DB에는 `0044`부터 최신 `0056` 마이그레이션을 프런트엔드보다 먼저 적용합니다. `0054` 적용 후 금융기관 계정과 기존 제공·열람 작업은 차단되고, `0055`는 사건번호 기반의 제한된 관리자 사고 대응 권한을 추가하며, `0056`은 관리자 호출 제한·개인정보 응답 상한·보안 집계 최적화를 적용합니다. 과거 이력은 감사용으로 보존됩니다.

```sh
npm run production:check
npm run gateway:test
```

운영 문서:

- [출시 점검표](docs/PRODUCTION_READINESS.md)
- [Go 보안 게이트웨이](docs/security/GO_GATEWAY.md)
- [기존 자료 이관과 정리](docs/security/MIGRATION.md)
- [운영·사고·복구 절차](docs/security/OPERATIONS.md)
- [플랫폼 관리자 권한과 생성](docs/security/PLATFORM_ADMIN.md)
- [2026-09-22 보안·최적화 검토 기록](docs/security/SECURITY_REVIEW_2026-09-22.md)
- [무설치 로컬 우선 구조](docs/security/WEB_LOCAL_FIRST.md)
- [선택형 온프레미스 배포](deploy/on-prem/README.md)
