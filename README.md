# ERP + 매출채권 증빙 플랫폼

제조업 2·3차 협력사를 위한 ERP 이며, 동시에 **매출채권 증빙 레이어**다.

## 이 시스템의 위치

```
납품 → 거래 데이터 축적·검증 → 매출채권 증빙 → 금융기관 심사 → 조기 현금화
                  ▲
            이 시스템의 범위
```

- 새로운 금융 상품을 만들지 않는다. **자금을 지급하는 주체는 금융기관**이다.
- 기존 ERP 를 대체하지 않는다. 다만 일반 ERP 의 **자가 입력 기록은 금융기관이 심사 근거로 삼기 어렵다**.
  그래서 이 시스템은 "거래 상대방 확인"과 "위변조 검증"을 데이터 모델에 내장한다.
- 거래처·단가·계약 조건은 민감 정보다. "보지 않겠다"는 약속이 아니라 **구조적으로 볼 수 없게** 만든다.

## 기술 스택

| 영역 | 선택 |
| --- | --- |
| 프레임워크 | Next.js 16 (App Router), React 19, TypeScript strict |
| 데이터 | Supabase PostgreSQL 17 (`mjawogjncaxksgjrxput`), RLS 전면 적용 |
| 인증 | Supabase Auth (`auth.users` 1:1 ↔ `public.users`) |
| 비즈니스 로직 | Server Actions + 원자성이 필요한 연산은 PostgreSQL 함수(RPC) |
| 검증 | zod 4 |
| 암호화 | Web Crypto API (Part 2, 클라이언트 측 AES-GCM + SHA-256) |

## 진행 상태

- [x] **Part 1. ERP 기본 모듈** — companies / users / partners / items / inventory_transactions / delivery_confirmations / inventory_balances
- [x] 감사 로그 기반 인프라 (`audit_logs`, append-only)
- [ ] **Part 2. 증빙·보안 모듈** — data_hashes / access_requests / 클라이언트 암호화 / 해시 대조 라우팅

## ERD (Part 1)

```
                    ┌───────────────┐
                    │   companies   │  company_type: supplier | buyer | financial_institution
                    │  (참여 주체)  │  tier: 공급망 차수 (금융기관은 null)
                    └───┬───┬───┬───┘
       ┌────────────────┘   │   └────────────────┐
       │ company_id         │ partner_company_id │ confirming_company_id
┌──────▼──────┐      ┌──────▼──────┐             │
│    users    │      │  partners   │             │
│ (auth 1:1)  │      │  (거래처)   │             │
│ role        │      │ verification_status       │
└──────┬──────┘      └──────┬──────┘             │
       │ created_by         │ partner_id         │
       │              ┌─────▼──────────────┐     │
┌──────▼──────┐       │ inventory_         │     │
│    items    ├──────►│ transactions       │     │
│ (품목마스터)│item_id│  (입출고 원장)     │     │
└──────┬──────┘       └─────┬──────────────┘     │
       │                    │ 1:1                │
       │              ┌─────▼──────────────┐     │
       │              │ delivery_          │◄────┘
       │              │ confirmations      │
       │              │ (상대방 확인)      │
       │              └────────────────────┘
       │
┌──────▼──────────────┐        ┌──────────────────┐
│ inventory_balances  │        │   audit_logs     │
│ (VIEW, 원장 집계)   │        │  (append-only)   │
└─────────────────────┘        └──────────────────┘
```

### 핵심 관계

- `inventory_transactions` 가 **단일 진실 공급원**이다. 재고는 `inventory_balances` VIEW 로 집계한다.
- `transaction_type = 'outbound'` 인 행이 **매출채권 증빙의 원천 데이터**다.
- `delivery_confirmations` 는 원장 1행당 최대 1건(UNIQUE). 자가 입력 기록을 "상대방이 확인한 기록"으로 승격시킨다.
- 테넌트 교차 방지를 위해 `item_id` / `partner_id` / `created_by` 는 단일 FK 가 아니라
  **`(company_id, <id>)` 복합 FK** 로 연결된다. 다른 테넌트의 행을 참조하는 것이 DB 차원에서 불가능하다.

## RLS 정책 요약

모든 테이블에 RLS 가 활성화되어 있고(7/7), 정책은 `to authenticated` 로만 부여된다.
추가로 `anon` 롤의 테이블·함수·시퀀스 권한은 전부 회수했다(`0011_hardening.sql`).

테넌트 기준점은 `app.current_company_id()` 하나다. 정책이 다른 테이블을 참조할 때 생기는
**정책 간 무한 재귀**는 `SECURITY DEFINER` 헬퍼(`app.owns_transaction`, `app.is_transaction_counterparty` 등)로 끊는다.

| 테이블 | SELECT | INSERT | UPDATE | DELETE |
| --- | --- | --- | --- | --- |
| `companies` | 자사 + 거래처로 연결된 기업 + 나에게 납품 확인을 요청한 기업 | ❌ (bootstrap RPC 전용) | 자사 admin | ❌ |
| `users` | 같은 기업 | 자사 admin | 자사 admin (본인 권한 승격 불가) | 자사 admin (본인 제외) |
| `partners` | 소유 테넌트 + 연결된 상대 기업 | 소유 테넌트 | 소유 테넌트 / 상대 기업(확인 상태만) | 소유 테넌트 admin |
| `items` | 소유 테넌트 | 소유 테넌트 | 소유 테넌트 | 소유 테넌트 admin |
| `inventory_transactions` | 소유 테넌트 + 확인 요청을 받은 상대방 | 소유 테넌트(+`created_by = auth.uid()`) | 소유 테넌트 admin | 소유 테넌트 admin |
| `delivery_confirmations` | 확인 주체 + 원장 소유자 | 원장 소유자(`pending` 만) | **확인 주체만**, `pending` → `confirmed`/`disputed` | ❌ |
| `audit_logs` | 행위자 기업 + 감사 대상 기업 | 본인 테넌트 | ❌ | ❌ |

### 데이터 모델이 강제하는 신뢰 규칙

| 규칙 | 강제 지점 |
| --- | --- |
| 납품 기록 소유 기업은 스스로 확인할 수 없다 | `app.delivery_confirmations_guard` (INSERT 시 공급사=확인주체 차단) + UPDATE 정책 |
| 거래관계 확인(`verified`)은 상대 기업만 할 수 있다 | `app.partners_guard` (소유 테넌트의 self-verification 차단) |
| 확인된 납품 기록은 수정·삭제 불가 | `app.inventory_transactions_guard` (UPDATE/DELETE 트리거) |
| 확인/이의제기는 `pending` 에서 한 번만 | 트리거 + RPC 의 `where status = 'pending'` 조건 |
| 감사 로그는 추가만 가능 | 트리거(UPDATE/DELETE/TRUNCATE) + `REVOKE` (anon/authenticated/service_role) + 정책 부재 |
| 기업 유형은 변경 불가 | `app.companies_guard` — `financial_institution` 으로의 전환은 권한 상승 |
| 재고 음수 방지 | `record_outbound_transaction` 의 품목 단위 advisory lock + 재고 확인 |
| 금액 정확성 | `numeric(18,4)`, `amount` 는 생성 컬럼(`quantity * unit_price`) |

## Server Actions (Part 1)

| 액션 | 파일 | 구현 방식 |
| --- | --- | --- |
| `createPartner` / `updatePartner` / `listPartners` | `app/actions/partners.ts` | 테이블 질의 + RLS |
| `requestPartnerVerification` / `respondPartnerVerification` | `app/actions/partners.ts` | RPC (상태 변경 + 감사 로그) |
| `createItem` / `listItems` | `app/actions/items.ts` | 테이블 질의 + RLS |
| `recordInboundTransaction` | `app/actions/inventory.ts` | RPC (원장 + 감사 로그) |
| `recordOutboundTransaction` | `app/actions/inventory.ts` | RPC (재고 검증 + 원장 + `pending` 확인 요청 + 감사 로그) |
| `getInventoryBalance` | `app/actions/inventory.ts` | VIEW 집계 + 원장 이력 |
| `confirmDelivery` | `app/actions/deliveries.ts` | RPC (상태 변경 + 감사 로그) |
| `listDeliveryConfirmations` | `app/actions/deliveries.ts` | 테이블 질의 + RLS |

모든 액션은 `ActionResult<T>` 를 반환한다. 예외를 던지지 않고 오류를 값으로 다룬다.

```ts
type ActionResult<T> = { ok: true; data: T } | { ok: false; error: ActionError };
```

DB 함수는 `error_token: 사람이 읽는 메시지` 형태로 예외를 던지고, `lib/errors.ts` 가 이를
도메인 오류 코드(`INSUFFICIENT_STOCK`, `TENANT_MISMATCH`, `IMMUTABLE_RECORD`, `HASH_MISMATCH` …)로 환원한다.

### 왜 일부 로직이 DB 함수인가

`supabase-js` 의 개별 질의는 각각 별도 HTTP 요청이라 트랜잭션으로 묶이지 않는다.
"원장 기록 + 확인 요청 생성 + 감사 로그"처럼 원자성이 필요한 연산은 PostgreSQL 함수로 구현하고
액션은 한 번만 호출한다. 모든 RPC 는 `SECURITY INVOKER` 이므로 **RLS 를 우회하지 않으며**,
감사 로그의 내용을 클라이언트가 임의로 지정할 수 없다.

## 개발

```bash
npm install
cp .env.example .env.local   # Supabase URL / publishable key 입력
npm run dev
```

```bash
npm run typecheck   # tsc --noEmit
npm run build
```

### 마이그레이션

`supabase/migrations/` 의 파일은 **번호 순서대로** 실행한다. 각 파일은 테이블 DDL + RLS 정책 + 트리거를 함께 담는다.

```
0001_foundation.sql                 app 스키마, 열거형, RLS 헬퍼
0002_companies.sql                  참여 주체
0003_users.sql                      테넌트 연결 + 최초 온보딩 RPC
0004_audit_logs.sql                 append-only 감사 로그
0005_partners.sql                   거래처 + 거래관계 확인
0006_items.sql                      품목 마스터
0007_inventory_transactions.sql     입출고 원장
0008_delivery_confirmations.sql     상대방 확인
0009_inventory_balances.sql         재고 VIEW + 재고 헬퍼
0010_erp_rpcs.sql                   원자적 연산 RPC
0011_hardening.sql                  anon 권한 회수
0012_harden_function_search_path.sql  트리거 함수 search_path 고정
```

타입 재생성:

```bash
supabase gen types typescript --project-id mjawogjncaxksgjrxput > types/database.ts
```

## 설계 결정 메모

- **Materialized View 를 쓰지 않는다.** MV 는 `security_invoker` 를 지원하지 않아 소유자 권한으로 읽히며,
  이는 테넌트 간 데이터 누출 경로가 된다. `inventory_balances` 는 `security_invoker = true` VIEW 다.
- **`audit_logs` 를 Part 1 에 먼저 만들었다.** `confirmDelivery` 가 "상태 변경 + 감사 로그"를
  한 트랜잭션으로 기록해야 하므로 기반 인프라로 선행 구축했다.
- **`audit_logs.target_company_id` 를 추가했다.** 분쟁 시 "내 데이터에 누가 접근했는지"를
  데이터 소유자가 직접 확인해야 하므로, 행위자(actor)만으로는 부족하다.
- **사업자등록번호는 체크디짓까지 검증한다** (`lib/validation.ts`). 테스트용 더미 번호가 거부될 수 있다.
- **감사 로그용 공용 쓰기 API 를 노출하지 않았다.** 클라이언트가 임의의 감사 항목을 만들 수 있으면
  로그의 증거 가치가 떨어지므로, 액션 단위 RPC 안에서만 기록한다.

## 남은 작업 / 알려진 제약

- **Part 2 (증빙·보안)**: `data_hashes`, `access_requests`, `lib/crypto.ts`, 해시 대조 후 라우팅.
  금융기관 열람을 위해 `companies` / `inventory_transactions` 의 SELECT 정책에
  "`access_requests` 가 `APPROVED` 이고 만료되지 않은 범위" 조건을 추가해야 한다.
- **UI 없음**: 현재는 스키마 + 서버 액션 레이어까지다. 화면 작업 시 `revalidatePath` 연결이 필요하다.
- **세션 갱신 미들웨어 없음**: `middleware.ts` 로 Supabase 세션 리프레시를 붙이는 것이 좋다.
- **기존 기업에 직원 추가(초대) 흐름 없음**: `bootstrap_company_and_owner` 는 최초 admin 1명만 만든다.
- **DB 소유자(`postgres`) 통제**: 트리거는 테이블 소유자가 비활성화할 수 있다.
  감사 로그의 불변성을 운영 환경에서 완결하려면 소유자 접속 자체를 별도로 통제해야 한다.
- **`bootstrap_company_and_owner` 는 의도적으로 `SECURITY DEFINER`** 다
  (`companies` 에 INSERT 정책이 없으므로). 이미 프로필이 있는 사용자는 내부에서 차단한다.
  Supabase 보안 린터가 이 항목을 경고로 표시하는 것은 예상된 동작이다.
