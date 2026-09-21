# 납품

중소 공급기업의 거래 증빙을 기기에 암호화해 보관하고, 확인된 매출채권의 최소정보만 금융기관에 안전하게 제출하는 로컬 우선 웹 플랫폼입니다. 별도 데스크톱 앱이나 브라우저 확장 프로그램 없이 사용합니다.

## 역할과 핵심 흐름

1. 기업이 CSV/XLSX 거래자료와 원본 증빙을 기기에서 검토·암호화합니다.
2. 서버에는 거래 당사자, 합계금액, 납품일, 만기일, 해시와 정정 관계만 기록합니다.
3. 구매기업이 MFA 계정으로 거래 사실을 확인하거나 이의를 남깁니다.
4. 공급기업 관리자가 거래별 금융기관·열람기간·제공범위에 동의합니다.
5. 승인된 금융기관이 유효한 거래만 골라 은행 제출 ZIP을 만듭니다.
6. 플랫폼 관리자는 고객 업무자료나 사업 지표를 보지 않고 접근 경계, 감사 체인, 금융기관 신원만 관리합니다.

## 은행 제출 ZIP

- `매출채권 검토요약.docx`: 은행 내부 검토용 요약과 거래표
- `거래목록.csv`: 후속 심사 시스템용 거래 목록
- `검증자료.json`: 동의, 상대방 확인, 정정 이력과 전체 해시
- `MANIFEST.json`: 각 파일의 크기와 SHA-256 해시

묶음 생성 전에 동의 만료·철회, 수신기관 일치, 상대방 확인, 미래 납품일, 증빙 해시, 정정 이력 연속성과 중복을 다시 검사합니다. 이 자료는 거래 증빙이며 대출 승인, 현재 채권 잔액 또는 회수 가능성을 보증하지 않습니다.

## 데이터 경계

| 위치 | 저장 정보 |
| --- | --- |
| 기업 기기 IndexedDB/선택 폴더 | AES-256-GCM으로 암호화한 품목, 수량, 단가, 연락처, 계약 조건, 원본 파일과 로컬 이력 |
| 서버 비공개 스키마 | 거래 당사자, 합계금액, 날짜, 해시, 확인·정정·건별 동의·철회와 감사 이력 |
| Supabase Auth | 로그인, MFA, 기업·구성원 식별정보 |

원본, 품목 상세, 수량, 단가와 복호화 키는 새 업무 경로에서 서버로 보내지 않습니다. 금액은 서버에 남는 민감한 최소 메타데이터입니다. 정정과 취소는 기존 기록을 바꾸지 않고 앞선 기록을 참조하는 새 이벤트로 남깁니다.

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

필수 환경변수는 `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, 운영 환경의 HTTPS `NEXT_PUBLIC_SITE_URL`입니다. 앱에 DB 소유자 키나 `service_role` 키를 넣지 않습니다.

## 배포

기존 DB에는 프런트엔드보다 먼저 `0044`부터 최신 `0053`까지 마이그레이션을 적용해야 합니다. 실제 배포 전에는 다음을 실행하고 MFA, 기업 확인, 동의·철회, 은행 다운로드를 실제 계정으로 다시 확인합니다.

```sh
npm run production:check
npm run gateway:test
```

운영 문서:

- [출시 점검표](docs/PRODUCTION_READINESS.md)
- [Go 보안 게이트웨이](docs/security/GO_GATEWAY.md)
- [기존 자료 이관과 정리](docs/security/MIGRATION.md)
- [운영·사고·복구 절차](docs/security/OPERATIONS.md)
- [무설치 로컬 우선 구조](docs/security/WEB_LOCAL_FIRST.md)
- [선택형 온프레미스 배포](deploy/on-prem/README.md)
