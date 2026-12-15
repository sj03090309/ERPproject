<div align="center">

# 모아크 · Moarc

**납품을 증빙으로. 상세 자료는 내 기기에, 서버에는 확인용 지문만.**

2·3차 협력사의 납품 기록을 상대 회사가 확인한 매출채권 자료로 바꿔 주는 로컬 우선(local-first) 웹·iOS 플랫폼

[![CI](https://github.com/sj03090309/ERPproject/actions/workflows/ci.yml/badge.svg)](https://github.com/sj03090309/ERPproject/actions/workflows/ci.yml)
![Next.js](https://img.shields.io/badge/Next.js-16-000000?logo=nextdotjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![Go](https://img.shields.io/badge/Go-1.27-00ADD8?logo=go&logoColor=white)
![SwiftUI](https://img.shields.io/badge/SwiftUI-F05138?logo=swift&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Supabase-4169E1?logo=postgresql&logoColor=white)
![Playwright](https://img.shields.io/badge/E2E-Playwright-2EAD33?logo=playwright&logoColor=white)

[로그인 없이 체험](#로그인-없이-체험) · [화면](#화면) · [구조](#구조) · [풀었던 문제](#풀었던-문제) · [검증](#검증)

</div>

## English summary

Moarc is a **local-first web + iOS app** that turns a small supplier's delivery records into evidence a lender can trust, **without uploading the sensitive details**. The buyer confirms each delivery after an MFA login. The server stores only counterparties, totals, dates and hashes. Items, unit prices, contracts and files stay **AES-256-GCM encrypted on the company's own device**.

- **Collections & aging**: track payments and bucket what is still owed (not yet due / 1–30 / 31–60 / 61–90 / 91+ days).
- **E-tax-invoice import**: reads the Korean NTS standard XML and pairs each invoice with the matching delivery so nothing is counted twice.
- **3-way match**: purchase order vs. delivery vs. tax invoice, with shortages, overages, price and amount differences.
- **Submission pack**: one ZIP (summary DOCX, CSV, verification JSON, SHA-256 list) that the company hands to a bank itself. No bank API, no automatic sending.
- **Engineering highlights**: Next.js → Go security gateway → restricted Postgres role; one encrypted vault format shared and cross-tested between web and iOS; browser E2E on Chromium **and** WebKit against the real Go gateway and a throwaway Postgres; 70 SQL migrations; no third-party Swift packages.

> A no-login demo runs on your own machine with `npm ci && npm run demo` (see below). It is intentionally not exposed on the deployed site.

---

## 문제와 해결

| 문제 | 모아크의 방식 |
| --- | --- |
| 작은 협력사는 납품을 했다는 것을 금융기관에 증명하기 어렵습니다. | 납품받은 회사가 직접 ‘맞아요/문제 있어요’를 남기고, 확인된 거래만 제출 서류 한 묶음(ZIP)이 됩니다. |
| 그렇다고 품목·단가·계약서를 남의 서버에 올리기는 부담스럽습니다. | 상세 자료는 내 기기에만 암호화해 두고, 서버에는 당사자·합계금액·날짜·해시만 보냅니다. |
| 누가 얼마를 안 줬는지, 발주한 대로 납품·청구했는지 엑셀로 맞춰 봅니다. | 연체 기간별 수금 현황과 발주–납품–세금계산서 3자 대조를 기기 장부에서 바로 계산합니다. |

## 로그인 없이 체험

```sh
npm ci
npm run demo      # → http://127.0.0.1:3000/demo
```

계정도 설정 파일도 필요 없습니다(Node.js 24 이상). 가짜 회사 두 곳의 자료로 시작하고, 서버를 부르지 않으며, 새로 고치면 처음으로 돌아갑니다. ‘납품하는 회사 / 납품받는 회사’를 바꿔 가며 거래 확인까지 끝까지 해 볼 수 있습니다.
보안상 배포된 사이트에는 열려 있지 않고(주소가 없는 페이지), 위 명령으로 로컬에서 실행할 때만 열립니다.

## 화면

| 홈 — 지금 할 일 | 수금 — 받을 돈과 연체 |
| --- | --- |
| ![홈 화면](docs/screenshots/home.png) | ![수금 화면](docs/screenshots/collections.png) |
| **세금계산서 — XML 등록과 납품 짝짓기** | **발주 대조 — 발주·납품·세금계산서** |
| ![세금계산서 화면](docs/screenshots/tax-invoice.png) | ![발주 대조 화면](docs/screenshots/orders.png) |
| **거래 확인 — 납품받는 회사** | **제출 서류 — 은행 제출용 묶음** |
| ![거래 확인 화면](docs/screenshots/buyer-confirm.png) | ![제출 서류 화면](docs/screenshots/submission.png) |

모바일(320px~)도 같은 흐름으로 쓸 수 있습니다.

<p align="center"><img src="docs/screenshots/mobile-collections.png" alt="모바일 수금 화면" width="280"></p>

## 주요 기능

- **납품 기록과 상대방 확인** — MFA 로그인한 상대 회사가 확인하거나 이의를 남깁니다. 정정·취소는 덮어쓰지 않고 새 기록으로 쌓입니다.
- **파일로 한 번에 등록** — CSV/XLSX, 그리고 국세청 표준 **전자세금계산서 XML**. 직접 적은 납품과 겹치는 계산서는 짝지어 두 번 잡히지 않습니다.
- **수금·연체 관리** — 받은 돈을 적으면 남은 금액을 결제일 전 / 1~30 / 31~60 / 61~90 / 91일 초과로 나눕니다.
- **3자 대조** — 발주 대비 납품 부족·초과, 단가 차이, 계산서 누락·금액 차이를 표시합니다.
- **제출 서류** — 요약 DOCX, 거래 CSV, 검증 JSON, SHA-256 목록을 ZIP 하나로 만듭니다. 제출은 기업이 직접 합니다(은행 API·자동 전송 없음).
- **iOS 앱** — 같은 서버·같은 암호화 장부를 쓰는 SwiftUI 네이티브 앱([ios/README.md](ios/README.md)).
- **운영 도구** — 플랫폼 관리자 대시보드, 서비스 공지, 사고 대응(회사·계정 보류와 복구), 기록 무결성 점검.

## 구조

```mermaid
flowchart LR
  subgraph 기업 기기
    W[웹 · Next.js] --- V[(암호화 장부\nAES-256-GCM)]
    I[iOS · SwiftUI] --- V2[(암호화 장부)]
  end
  W -- 당사자·금액·날짜·해시 --> G[Go 보안 게이트웨이]
  I -- 당사자·금액·날짜·해시 --> G
  G -- 제한된 DB 역할 --> D[(Supabase PostgreSQL\n비공개 스키마 · 감사 해시 체인)]
  W -. 로그인·MFA .-> A[Supabase Auth]
  I -. 로그인·MFA .-> A
```

| 위치 | 저장 정보 |
| --- | --- |
| 기업 기기(IndexedDB/선택 폴더, iOS) | 품목, 수량, 단가, 연락처, 원본 파일, 수금·발주 기록 — 모두 암호화 |
| 서버 비공개 스키마 | 거래 당사자, 합계금액, 날짜, 해시, 확인·정정·감사 이력 |
| Supabase Auth | 로그인, MFA, 기업·구성원 식별정보 |

| 영역 | 기술 |
| --- | --- |
| 웹 | Next.js 16(App Router) · React 19 · TypeScript · Tailwind CSS · Zod — 런타임 의존성 8개 |
| 서버 | Go 보안 게이트웨이(제한된 DB 역할로만 접속) · PostgreSQL(Supabase) · 마이그레이션 70개 |
| iOS | SwiftUI · CryptoKit · 외부 Swift 패키지 없음 |
| 검증 | node:test · PGlite(DB 정책 시험) · Playwright(Chromium·WebKit) · Swift Testing · govulncheck |
| 배포 | Vercel(서울 리전) + Go 컨테이너. 운영 도메인에 연결하지 않은 배포로 확인한 뒤 승격 |

## 풀었던 문제

1. **원본을 안 받고도 검증 가능하게.** 서버는 상세 내용을 모릅니다. 대신 거래마다 nonce를 섞은 문서 해시와 원본 파일 해시를 남겨, 나중에 제출된 파일이 그때 그 파일인지 누구나 대조할 수 있게 했습니다.
2. **웹과 iOS가 같은 암호화 장부를 읽게.** 두 구현이 키 유도·JSON 직렬화까지 같아야 해서, 웹이 만든 백업을 iOS 시험이 열고 해시를 대조합니다. 모르는 키가 있으면 거부하는 엄격한 형식이라, 새 항목은 선택 키로 넣고 앱이 원문 그대로 보존합니다.
3. **같은 거래가 두 경로로 들어올 때.** 직접 적은 납품(공급가액)과 전자세금계산서(합계)가 겹치면 받을 돈이 두 배가 되거나 세액 10%가 빠집니다. 계산서를 납품과 짝지어 저장하고, 월합계 계산서·취소 후 재입력·정정까지 시험으로 고정했습니다([tests/erp-features.test.mjs](tests/erp-features.test.mjs)).
4. **서버와 브라우저가 같은 글자를 그리게.** 리눅스 WebKit이 날짜의 ‘오후’를 ‘PM’으로 그려 서버 화면과 어긋나는 오류(React hydration)를 CI에서 잡았습니다. 로케일 표기에 기대지 않고 한국 시간대 기준으로 직접 조립해 해결했습니다.
5. **운영을 건드리지 않고 올리기.** 운영 환경 변수로 빌드하되 도메인에는 연결하지 않는 배포를 먼저 만들어 확인하고, 그 배포를 그대로 승격합니다. 문제가 생기면 직전 배포로 즉시 되돌릴 수 있습니다.

## 검증

- **단위·정책** `npm test` — 99개. 암호화 장부, 가져오기, 수금, 3자 대조, 권한, 사고 대응을 시험하고, PGlite로 만든 임시 DB에서 행 단위 보안 정책까지 확인합니다.
- **전체 흐름** `npm run test:browser` — 실제 Go 게이트웨이와 임시 DB를 띄워 Chromium·WebKit으로 로그인부터 거래 확인·제출 ZIP까지, 모바일 폭(320px~)과 체험 모드를 포함해 확인합니다.
- **서버** `npm run gateway:test` — Go 시험과 퍼징, 취약점 검사(`govulncheck`).
- **iOS** Swift Testing 27개 + UI 흐름 시험(로컬).
- **CI** 위 항목에 더해 비밀값 검사, `npm audit`, 프로덕션 빌드, 앱·게이트웨이 Docker 이미지 빌드까지 매 푸시마다 돌립니다. Dependabot이 의존성 갱신을 묶어서 올립니다.

실행 방법과 배포·운영 절차는 [개발·운영 안내](docs/DEVELOPMENT.md)에 있습니다.

## 한계

- 제출 묶음은 거래 사실 증빙입니다. 대출 승인, 현재 채권 잔액, 회수 가능성을 보증하지 않습니다.
- 수금·발주·세금계산서 짝은 기기 장부에만 있고 상대 회사에 보이지 않습니다. 수금은 손으로 적으며 은행 거래내역과 연결하지 않습니다.
- 상세 자료는 기기 사이에 자동 동기화되지 않습니다. 암구문과 백업을 모두 잃으면 복구할 수 없습니다.
- iOS 앱은 포트폴리오용으로 소스만 공개하며 앱스토어에는 배포하지 않았습니다.

## 문서

- [개발·운영 안내](docs/DEVELOPMENT.md) · [제품 확인 시나리오](DEMO.md)
- [출시 점검표](docs/PRODUCTION_READINESS.md)
- 개인정보 처리방침 `/privacy`, 이용약관 `/terms` — 운영자·보호책임자·보관 기간 값은 `lib/legal.ts`, 보유·파기 절차는 [운영 문서](docs/security/OPERATIONS.md#개인정보-보유와-파기)
- [2026-10-05 점검과 보강 기록](docs/review-2026-10-05.md)
- [Go 보안 게이트웨이](docs/security/GO_GATEWAY.md)
- [기존 자료 이관과 정리](docs/security/MIGRATION.md)
- [운영·사고·복구 절차](docs/security/OPERATIONS.md)
- [플랫폼 관리자 권한과 생성](docs/security/PLATFORM_ADMIN.md)
- [2026-09-22 보안·최적화 검토 기록](docs/security/SECURITY_REVIEW_2026-09-22.md)
- [2026-12-15 전체 보안 점검 기록](docs/security/SECURITY_REVIEW_2026-12-15.md) · [보안 정책·취약점 신고](SECURITY.md)
- [무설치 로컬 우선 구조](docs/security/WEB_LOCAL_FIRST.md)
- [선택형 온프레미스 배포](deploy/on-prem/README.md)
