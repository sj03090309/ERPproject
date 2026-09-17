# ERP + 매출채권 증빙 플랫폼

제조업 2·3차 협력사를 위한 ERP 이며, 동시에 **매출채권 증빙 레이어**다.

심사·시연용 진행 순서는 [DEMO.md](DEMO.md) 에 정리되어 있다.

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
- [x] **Part 2. 증빙·보안 모듈** — data_hashes / access_requests / 클라이언트 암호화 / 해시 대조 라우팅
- [x] **UI** — 로그인·온보딩, ERP 화면(거래처·품목·입출고·납품확인), 증빙 워크벤치, 열람 승인, 감사 로그
- [x] **종단간 봉인 전달** — 금융기관 공개키로 봉인, 플랫폼은 암호문만 중계, 수신 측이 직접 대조
- [x] **거래처 자동 연결** — 미가입 거래처가 가입하면 과거 채권도 증빙으로 승격 가능
- [x] **직원 초대** — 이메일 일치 기반 합류 (service_role 키 없이)
- [x] **회귀 테스트** — 보안 경계 40개 단정 (`supabase/tests/security_assertions.sql`)
- [x] **만료 스케줄** — `pg_cron` 10분 간격 상태 정리
- [ ] 배포(Vercel), 사업자등록번호 소유 검증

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

### 증빙·보안 모듈 (Part 2)

```
┌──────────────────────┐                    ┌───────────────────────┐
│    data_hashes       │                    │   access_requests     │
│  (해시 커밋먼트)     │                    │  (열람 권한 통제)     │
│                      │                    │                       │
│ data_type            │                    │ requester_id  ──► 금융기관
│ source_type/source_id├──► 원장/확인기록   │ target_company_id ──► 협력사
│ hash_value (SHA-256) │                    │ scope: {transaction_ids}
│ storage_path ───┐    │                    │ status/expires_at     │
│ append-only     │    │                    │ append-only(이력)     │
└─────────────────┼────┘                    └──────────┬────────────┘
                  │                                    │
     ┌────────────▼──────────────┐      ┌──────────────▼─────────────────┐
     │ Storage: evidence 버킷    │      │ get_approved_evidence()        │
     │ <company_id>/<type>/*.enc │      │ 화이트리스트 컬럼만 반환       │
     │ AES-GCM 암호문만 허용     │      │ (수량·단가·품목 비공개)        │
     └───────────────────────────┘      └────────────────────────────────┘

┌──────────────────────────────────────────────────────────────────────────┐
│ evidence_transfers  (종단간 봉인 전달)                                   │
│                                                                          │
│ access_request_id ──► 승인된 열람 요청     wrapped_key : 수신 기업       │
│ data_hash_id ───────► 커밋먼트             (RSA-OAEP)   공개키로 봉인된  │
│ sender / recipient ─► 방향은 요청이 결정                 AES 키          │
│ storage_path ───────► transfers 버킷: <recipient>/<request>/*.sealed     │
│ verification_matched ► 수신 기업이 직접 대조한 결과 (한 번만 기록 가능)  │
└──────────────────────────────────────────────────────────────────────────┘
```

원본의 흐름 — **평문은 어느 단계에서도 서버를 거치지 않는다**:

```
협력사 브라우저                     플랫폼                      금융기관 브라우저
  │                                                              │ RSA-OAEP 키쌍 생성
  │                          공개키 ◄───────────────────────────── ┤ (비밀키는 기업이 보관)
  │
  │ 기업 암구문 → PBKDF2 → AES 키
  │ 원본 암호화 + 평문 SHA-256 계산
  ├── 암호문 ──────────────► evidence 버킷 (플랫폼 복호화 불가)
  ├── 해시값 ──────────────► data_hashes (커밋먼트)
  │
  │ (열람 승인 후)
  │ 복호화 → 로컬에서 커밋먼트 대조
  │ 문서마다 새 AES 키 생성 → 금융기관 공개키로 그 키를 봉인
  ├── 암호문 + 봉인된 키 ──► transfers 버킷 + evidence_transfers
  │                                                              │
  │                          커밋먼트 해시 ──────────────────────► │ 비밀키로 봉인 해제
  │                                                              │ 스스로 SHA-256 계산 → 대조
  │                          대조 결과 ◄───────────────────────── ┤ (성공·실패 모두 감사 로그)
```

최종 검증 주체가 **금융기관**이므로, 플랫폼도 협력사도 신뢰할 필요가 없다.

### 핵심 관계

- `inventory_transactions` 가 **단일 진실 공급원**이다. 재고는 `inventory_balances` VIEW 로 집계한다.
- `transaction_type = 'outbound'` 인 행이 **매출채권 증빙의 원천 데이터**다.
- `delivery_confirmations` 는 원장 1행당 최대 1건(UNIQUE). 자가 입력 기록을 "상대방이 확인한 기록"으로 승격시킨다.
- 테넌트 교차 방지를 위해 `item_id` / `partner_id` / `created_by` 는 단일 FK 가 아니라
  **`(company_id, <id>)` 복합 FK** 로 연결된다. 다른 테넌트의 행을 참조하는 것이 DB 차원에서 불가능하다.

## RLS 정책 요약

모든 테이블에 RLS 가 활성화되어 있고(11/11), 정책은 `to authenticated` 로만 부여된다.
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
| `data_hashes` | 소유 테넌트만 (금융기관 비공개) | 소유 테넌트(+`created_by = auth.uid()`) | ❌ | ❌ |
| `access_requests` | 요청 금융기관 + 열람 대상 기업 | **금융기관만**, `PENDING` 으로만 | **열람 대상 기업만**, `PENDING` → `APPROVED`/`REJECTED` | ❌ |
| `evidence_transfers` | 발신·수신 기업 | 발신 기업(세부 검증은 가드) | **수신 기업만**, 검증 결과 1회 | ❌ |
| `user_invitations` | 초대한 기업 구성원 (받는 사람은 전용 함수로) | 자사 admin | 자사 admin (미처리 건만) | ❌ |
| `storage.objects` (evidence) | `<company_id>/` 프리픽스 일치 | 동일 | ❌ | ❌ |
| `storage.objects` (transfers) | 수신 기업 + 열람 권한 유효할 때만 | 승인받은 발신 기업, 그 요청 경로에만 | ❌ | ❌ |

### 금융기관의 열람은 왜 RLS 가 아니라 함수인가

스펙의 "APPROVED 상태일 때만 조회 가능" 조건을 `inventory_transactions` 의 SELECT 정책에
추가하면 조건 자체는 만족하지만, **RLS 는 행 단위 권한이라 `unit_price` 까지 함께 열린다.**
최소 정보 공개 원칙과 충돌하므로 다음과 같이 나눴다.

- `access_requests` : RLS 로 통제 (요청 당사자만 조회, 대상 기업만 승인)
- 원장 데이터 : 금융기관에 **행 접근권을 주지 않고**, `get_approved_evidence()` 가
  승인·만료를 검사한 뒤 화이트리스트 컬럼만 반환한다.

공개 항목: 거래일, **채권 금액**, 거래명세서·발주서·세금계산서 번호, 세금계산서 연동 여부,
채무자 상호·사업자등록번호, 결제수단·결제기일, 만기일, 상대방 확인 상태, 증빙 해시 건수.

비공개 항목: **수량, 단가, 품목 정보, 창고·로트**.
`amount = quantity × unit_price` 이므로 수량과 금액을 함께 주면 나눗셈으로 단가가 드러난다.
심사에 필요한 것은 "납품 사실 + 채권 금액"이므로 수량은 공개 대상이 아니다.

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
| 증빙 해시는 사후 변경·삭제 불가 | `data_hashes` 트리거 + `REVOKE` + 정책 부재 |
| 해시 등록된 원장도 불변 | `app.inventory_transactions_guard` (해시 존재 시 UPDATE/DELETE 차단) |
| 해시는 반드시 실제 레코드를 가리킨다 | `app.data_hashes_guard` (source 소유 테넌트까지 검증) |
| 열람 범위는 대상 기업의 출고 기록만 | `app.validate_access_scope` — 제3자 거래가 섞이면 거부 |
| 열람 요청은 금융기관만 생성 | `app.access_requests_guard` + INSERT 정책 |
| 요청의 주체·대상·범위는 사후 변경 불가 | `app.access_requests_guard` (승인 후 범위 확대 차단) |
| 만료는 배치가 아니라 시각으로 판정 | `expires_at > now()` 조건을 함수·헬퍼에서 직접 검사 |
| 해시 대조 결과를 클라이언트가 주장할 수 없다 | 비교를 `verify_data_hash` 안에서 수행 |
| 검증 없는 전송 기록 불가 | `log_evidence_transmission` 이 선행 `verification.succeeded` 로그를 요구 |
| 암호화 블롭만 업로드 | evidence·transfers 버킷 `allowed_mime_types = application/octet-stream` |
| 봉인 전달의 방향은 열람 요청이 결정 | `app.evidence_transfers_guard` (대상↔요청자 역할 고정) |
| 봉인 시점의 공개키와 기록이 일치해야 한다 | 가드가 `public_key_registered_at` 대조 (키 교체 시 재봉인 요구) |
| 비밀키 성분이 섞인 JWK 는 저장 불가 | `register_public_key` + zod 스키마 + 클라이언트 3중 차단 |
| salt 는 한 번만 설정 | `app.companies_guard` (변경 시 기존 블롭이 고아가 된다) |
| 전달 기록은 수정·삭제 불가, 검증 결과는 1회만 | 가드 트리거 + `REVOKE` + RLS |
| 만료 후에는 봉인 키·경로를 제공하지 않는다 | `get_evidence_inbox` 와 Storage 정책이 각각 시각 검사 |
| 자동 연결은 사업자등록번호 일치만 근거로 한다 | `app.partners_guard` (다른 컬럼이 하나라도 바뀌면 거부) |
| 초대만으로는 권한이 없다 | `accept_invitation` 이 auth 이메일과 초대 이메일을 대조 |
| 초대는 한 번만 처리된다 | 부분 유니크 인덱스 + 가드(수락·취소 후 변경 불가) |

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

### 증빙·보안 (Part 2)

| 액션 | 파일 | 구현 방식 |
| --- | --- | --- |
| `registerDataHash` / `listDataHashes` | `app/actions/evidence.ts` | RPC (해시 등록 + 감사 로그) / 테이블 질의 |
| `requestDataAccess` | `app/actions/evidence.ts` | RPC (범위 검증 + 요청 생성 + 감사 로그, 단일 트랜잭션) |
| `resolveDataAccess` / `listAccessRequests` | `app/actions/evidence.ts` | RPC (승인·만료 부여 + 감사 로그) / 테이블 질의 |
| `getApprovedEvidence` | `app/actions/evidence.ts` | SECURITY DEFINER 함수 (최소 공개 + 열람 로그) |
| `sealEvidenceTransfer` / `listTransferTargets` / `listSentTransfers` | `app/actions/evidence.ts` | 봉인 전달 등록 (범위·경로·공개키 검증은 DB 가드) |
| `getEvidenceInbox` / `recordTransferVerification` | `app/actions/evidence.ts` | 수신함 조회 / 수신 측 대조 결과 기록 |
| `getCompanyKeyStatus` / `setEncryptionSalt` / `registerPublicKey` | `app/actions/keys.ts` | 키 파라미터 조회·초기화, 수신용 공개키 등록 |

`lib/crypto.ts` (클라이언트 측, Web Crypto API)

| 함수 | 용도 |
| --- | --- |
| `generateEncryptionKey` / `exportKeyBase64` / `importKeyBase64` | 기업이 직접 보관하는 AES-256 키 |
| `deriveKeyFromPassphrase` | 암구문 기반 키 유도 (PBKDF2-SHA256, 600k 회) |
| `encryptForUpload` | 업로드 전 AES-GCM 암호화 + 평문 SHA-256 계산 |
| `decryptDownloaded` | 블롭 복호화 (키 불일치·변조 시 `CryptoError`) |
| `sha256Hex` | 평문 해시 (서버 재해싱에도 동일 함수 사용) |
| `buildEvidenceStoragePath` | `<company_id>/<data_type>/<uuid>.enc` 경로 생성 |
| `generateRecipientKeyPair` | 수신용 RSA-OAEP 3072 키쌍 생성 (공개키만 등록) |
| `importRecipientPublicKey` / `importRecipientPrivateKey` | JWK 로부터 키 복원 |
| `sealForRecipient` | 문서별 AES 키 생성 → 암호화 → 그 키를 수신 공개키로 봉인 |
| `unsealDocument` | 비밀키로 AES 키를 열고 문서 복호화 |
| `buildTransferStoragePath` | `<recipient>/<access_request>/<uuid>.sealed` 경로 생성 |

와이어 포맷
- evidence 버킷: `[IV 12바이트][AES-GCM 암호문]` (자사 키로만 열림)
- transfers 버킷: `[AES-GCM 암호문]` — IV 와 봉인된 키는 DB 컬럼에 있다.
  블롭만 유출되어도 봉인된 키 없이는 아무것도 알 수 없다.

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

## 화면

| 경로 | 역할 | 내용 |
| --- | --- | --- |
| `/login` | 공통 | 이메일·비밀번호 로그인 / 계정 생성 |
| `/onboarding` | 공통 | 기업 등록 (사업자등록번호·기업 유형은 이후 변경 불가) |
| `/dashboard` | 협력사·구매기업 | **확인된 채권 / 확인 대기 / 자가 입력** 금액 구분, 처리 대기 건수 |
| `/dashboard` | 금융기관 | 승인 대기 중인 요청 현황 |
| `/partners` | 협력사·구매기업 | 거래처 등록(사업자번호로 가입 여부 조회), 거래관계 확인 요청·응답 |
| `/items` | 협력사·구매기업 | 품목 마스터 + 현재고(원장 집계) + 안전재고 미달 표시 |
| `/inventory` | 협력사·구매기업 | 입출고 기록, 출고별 증빙 상태 |
| `/deliveries` | 거래 상대방 | 받은 납품 확인 요청 처리 (확인 / 이의제기) |
| `/evidence` | 협력사 | 키 유도 → 암호화 업로드 → 해시 등록 → 복호화·대조·전달 |
| `/access` | 협력사 | 열람 요청 승인(기간 선택) + 금융기관에 전달할 거래 식별자 |
| `/access` | 금융기관 | 열람 요청 생성 + 승인된 범위의 증빙 열람 |
| `/inbox` | 금융기관 | 봉인 문서 수신함 — 비밀키로 열고 커밋먼트와 직접 대조 |
| `/settings` | 공통 | 기업 정보, 키 관리, **직원 초대·구성원 관리** |
| `/audit` | 공통 | 감사 로그 (내가 행위자인 기록 + 내 데이터가 대상인 기록) |

금융기관 계정에는 ERP 화면이 아예 노출되지 않는다(`app/(app)/layout.tsx` 의 내비게이션 분기).

### 증빙 워크벤치의 키 취급

암구문에서 PBKDF2(600,000회)로 키를 유도하고, **키·암구문·평문은 서버로 전송하지 않는다.**
키는 화면 메모리에만 존재하며 `localStorage` 에도 저장하지 않는다(XSS 노출 방지).
같은 키를 다시 만들려면 salt 가 필요하므로, 운영에서는 salt 보관 UX 를 정해야 한다.

## 개발

```bash
npm install
cp .env.example .env.local   # Supabase URL / publishable key 입력
npm run dev
```

### 배포 (Vercel)

```bash
vercel link            # 프로젝트 연결 (최초 1회)
vercel env add NEXT_PUBLIC_SUPABASE_URL production
vercel env add NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY production
vercel --prod
```

배포 후 **Supabase 대시보드에서 반드시 함께 설정**할 것:

| 위치 | 설정 | 이유 |
| --- | --- | --- |
| Authentication → URL Configuration | Site URL 을 배포 도메인으로 | 이메일 확인 링크가 localhost 로 가지 않게 |
| Authentication → URL Configuration | Redirect URLs 에 배포 도메인 추가 | 인증 콜백 허용 |

`service_role` 키는 어디에도 넣지 않는다. 이 애플리케이션은 사용자 세션으로만 동작한다.

**공개 배포 시 주의**: 아래 시드 계정의 비밀번호는 이 저장소에 적혀 있다. 공개 URL 로
배포한다면 배포용 계정의 비밀번호는 반드시 저장소에 없는 값으로 교체할 것.

### 시드 데이터 (개발용)

`supabase/seed.sql` 은 빈 DB 에서만 실행된다. 실제 RPC 를 그대로 호출하므로
트리거·감사 로그까지 현실과 같은 상태가 만들어진다.

| 계정 | 역할 | 기업 |
| --- | --- | --- |
| `supplier@erp.test` | 협력사 (3차) | (주)한빛정밀 |
| `buyer@erp.test` | 구매기업 (1차) | 대성모빌리티(주) |
| `bank@erp.test` | 금융기관 | 한국상생은행 |

비밀번호는 공통 `REDACTED_TEST_PASSWORD` 이며, 사업자등록번호는 체크디짓만 맞춘 가상의 번호다.
**운영 DB 에서 실행하지 말 것.**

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
0013_data_hashes.sql                해시 커밋먼트 (append-only)
0014_access_requests.sql            열람 권한 통제 + 범위 검증
0015_evidence_disclosure.sql        최소 공개 창구 + 해시 등록 원장 불변화
0016_evidence_rpcs.sql              증빙·열람 RPC (대조·전송·만료)
0017_storage_evidence_bucket.sql    evidence 버킷 + Storage RLS
0018_hardening_part2.sql            anon 권한 회수 (Part 2 객체)
0019_receivable_summary.sql         매출채권 증빙 강도 요약 VIEW
0020_company_lookup.sql             거래처 연결용 기업 조회 (완전 일치)
0021_fix_function_grants.sql        함수 권한 정정 + 기본 권한 회수
0022_audit_action_additions.sql     감사 액션 값 추가 (키 등록·봉인 전달)
0023_company_key_material.sql       salt 영속화 + 수신용 공개키 등록
0024_evidence_transfers.sql         봉인 전달 기록 + 가드
0025_transfers_bucket_and_rpcs.sql  transfers 버킷 + 봉인/수신함/검증 RPC
0026_drop_plaintext_relay.sql       평문 중계 경로 제거
0027_partner_autolink.sql           거래처 자동 연결 + 과거 납품 백필
0028_partners_guard_autolink.sql    자동 연결 전이 허용 (번호 일치 근거)
0029_unconfirmed_deliveries.sql     미확인 납품 집계 VIEW
0030_invitation_audit_actions.sql   감사 액션 값 추가 (초대)
0031_user_invitations.sql           직원 초대 + 합류 RPC
0032_expire_access_schedule.sql     만료 상태 정리 스케줄 (pg_cron)
```

### 회귀 테스트

```
supabase/tests/security_assertions.sql
```

Supabase SQL Editor 또는 psql 에서 파일 전체를 실행한다. `BEGIN … ROLLBACK` 으로 감싸져
있어 데이터가 남지 않으며, 성공 시 `ALL ASSERTIONS PASSED` NOTICE 가 출력된다.
실패하면 어떤 단정이 깨졌는지(`[7-4] 범위 밖 증빙이 전달됨` 형태) 알려주고 전체가 롤백된다.

40개 단정이 다음을 확인한다: 테넌트 격리 · 자가 확인/검증 차단 · 재고 부족 거부 ·
확인·해시 등록 후 원장 불변 · 감사 로그 append-only · 열람 범위 검증 · 최소 정보 공개 ·
봉인 전달 방향·범위·경로·재검증 차단 · salt/기업유형 불변 · 거래처 자동 연결 ·
초대 이메일 일치 · anon 권한 0.

테스트가 "막혀야 하는 것이 막히는가"를 볼 때 주의점: **RLS 는 위반을 예외로 알리지 않고
행을 조용히 걸러낸다.** 그래서 어떤 단정은 '예외가 났는가'가 아니라 '값이 변하지 않았는가'로
확인한다. 실제로 이 차이 때문에 초기 테스트가 오탐을 냈다.

### Supabase 기본 권한에 대한 주의

Supabase 는 `ALTER DEFAULT PRIVILEGES` 로 `public` 스키마의 **신규 함수·테이블에
`anon` / `authenticated` 권한을 자동 부여**한다. 그래서 `REVOKE ALL ... FROM PUBLIC` 만으로는
역할별 부여가 남는다 — `PUBLIC` 의사 롤과 `anon` 롤은 다르다.

실제로 이 문제로 `lookup_company_by_business_number` 가 `anon` 에게,
`expire_access_requests` 가 `authenticated` 에게 열려 있었고 `0021` 에서 정정했다.
같은 마이그레이션에서 기본 권한 자체를 회수했으므로 이후 추가되는 객체는
`anon` 권한을 자동으로 받지 않는다. 익명 접근이 필요해지면 명시적으로 `GRANT` 해야 한다.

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
- **해시 대조를 DB 에서 수행한다.** 서버 액션이 결과만 보고하는 구조라면 클라이언트가 RPC 를
  직접 호출해 "검증 성공" 로그를 만들 수 있다. 비교와 로그를 같은 함수에 둬야 로그가 증거가 된다.
- **`data_hashes` 도 append-only 로 뒀다.** 잘못 등록한 해시를 지울 수 있으면 "지우고 다시 등록"으로
  커밋먼트를 우회할 수 있다. 정정은 새 레코드 추가로 하고, 그 이력 자체가 감사 대상이다.
- **`quantity` 를 금융기관에 공개하지 않는다.** `amount` 와 함께 주면 단가가 계산되기 때문이다.
- **만료를 배치에 의존하지 않는다.** `expire_access_requests()` 는 상태 정리용이고,
  실제 차단은 `expires_at > now()` 비교로 이뤄진다. 스케줄러가 멈춰도 권한은 닫힌다.
- **평문 중계 경로를 제거했다(0026).** 초기 구현은 복호화된 원본을 서버로 보내 서버가 해시를
  대조하는 방식이었다. 저장은 하지 않았지만 서버가 원문을 *보긴* 했다. 봉인 전달이 같은 목적을
  평문 없이 달성하므로 `verify_data_hash` / `log_evidence_transmission` 을 삭제했다.
  "서버가 평문을 보는 경로"를 남겨두면 그 자체가 신뢰의 구멍이 된다.
- **발신 전 대조는 브라우저에서 한다.** 협력사는 자기 커밋먼트를 읽을 수 있으므로 서버 왕복이
  필요 없다. 잘못된 문서를 보내기 전에 로컬에서 걸러낸다.
- **salt 는 서버가 보관한다.** salt 는 비밀이 아니고(공개되어도 키를 복원할 수 없다), 분실하면
  기존 증빙을 영구히 열 수 없다. 반대로 **암구문은 저장하지 않는다.**
- **키 교체를 허용하되 재봉인을 요구한다.** 금융기관이 키를 바꾸면 `public_key_registered_at`
  이 달라지고, 가드가 이를 대조해 오래된 공개키로의 봉인을 막는다. 이미 받은 문서는 기업이
  보관한 이전 비밀키로 열어야 한다.

## 남은 작업 / 알려진 제약

- **UI 없음**: 현재는 스키마 + 서버 액션 레이어까지다. 화면 작업 시 `revalidatePath` 연결이 필요하다.
- **비밀키 보관은 파일 다운로드 방식**: 금융기관이 키쌍을 만들면 비밀키 JSON 을 내려받아
  직접 보관한다. 운영에서는 HSM·외부 KMS 연동을 검토해야 한다. 비밀키를 서버로 보내는 경로가
  생기면 이 시스템의 전제가 무너진다.
- **큰 원본 처리**: 봉인 전달은 브라우저 → Storage 직접 업로드이므로 Server Action 본문 한도와
  무관하지만, 버킷 한도(50MB)를 넘는 문서는 분할 업로드 경로가 필요하다.
- **전달 실패 시 고아 블롭**: 봉인 업로드 성공 후 DB 등록이 실패하면 transfers 버킷에 읽을 수
  없는 블롭이 남는다(전달 레코드가 없으면 수신 기업도 접근 불가). 주기적 정리가 필요하다.
- **`expire_access_requests()` 스케줄 미설정**: `pg_cron` 등으로 주기 실행을 붙이면 좋다
  (보안상 필수는 아니다 — 만료는 시각 비교로 강제된다). 실행 권한은 `service_role` 에만 있다.
- **사업자등록번호 조회 빈도 제한 없음**: `lookup_company_by_business_number` 는 완전 일치만
  허용하고 상호·유형만 반환하지만, "이 번호가 가입했는지"는 드러난다. 운영에서는 호출 빈도
  제한을 두는 것이 좋다.
- **Supabase Auth 권장 설정**: 유출된 비밀번호 차단(HaveIBeenPwned 연동)이 비활성 상태다.
  대시보드 → Authentication → Password 에서 켜는 것을 권장한다. 이메일 확인 정책도 함께 검토.
- **사업자등록번호 소유 검증이 없다**: 가입 시 입력한 번호가 실제 그 기업의 것인지 확인하지
  않는다. 타인의 번호로 가입하면 그 번호를 가리키는 거래처 레코드에 자동 연결될 수 있다.
  운영에서는 사업자등록증 확인 또는 국세청 진위확인 API 연동이 필요하다. **가장 시급한 항목이다.**
- **초대 메일을 보내지 않는다**: 초대를 만들면 관리자가 직접 상대에게 알려야 한다.
  (Supabase Auth 의 초대 메일은 service_role 키를 요구하므로 이 애플리케이션의 원칙과 충돌한다)
- **세금계산서 대조 경로 미구현**: `confirmation_method = 'tax_invoice_match'` 는 스키마에만 있다.
  국세청 전자세금계산서 연동으로 상대방 확인을 자동화할 수 있다.
- **세션 갱신 미들웨어 없음**: `middleware.ts` 로 Supabase 세션 리프레시를 붙이는 것이 좋다.
- **기존 기업에 직원 추가(초대) 흐름 없음**: `bootstrap_company_and_owner` 는 최초 admin 1명만 만든다.
- **DB 소유자(`postgres`) 통제**: 트리거는 테이블 소유자가 비활성화할 수 있다.
  감사 로그의 불변성을 운영 환경에서 완결하려면 소유자 접속 자체를 별도로 통제해야 한다.
- **`SECURITY DEFINER` 함수 7개는 의도된 것이다.** Supabase 보안 린터가 이들을 경고로
  표시하는 것은 예상된 동작이며, 각각 RLS 로 표현할 수 없는 경계를 함수 내부에서 강제한다.

  | 함수 | DEFINER 인 이유 | 내부 가드 |
  | --- | --- | --- |
  | `bootstrap_company_and_owner` | `companies` 에 INSERT 정책이 없다(기업 생성 유일 경로) | 이미 프로필이 있으면 거부, 번호 중복 거부 |
  | `accept_invitation` | 합류 전에는 소속이 없어 RLS 로 매칭할 수 없다 | auth 이메일 = 초대 이메일, 만료·중복 검사 |
  | `get_my_invitations` | 같은 이유 | auth 이메일로만 필터 |
  | `get_approved_evidence` | 금융기관에 행 접근권을 주지 않고 컬럼을 좁히기 위해 | 요청자 일치 + APPROVED + 만료 검사 |
  | `get_evidence_inbox` | 커밋먼트(다른 테넌트 소유)를 수신 기업에 보여야 한다 | 수신 기업으로 필터, 만료 시 봉인 키 제거 |
  | `record_transfer_verification` | 대조 대상 해시가 발신 기업 소유다 | 수신 기업 일치 + 1회 기록 |
  | `lookup_company_by_business_number` | 관계 없는 기업을 찾아야 연결을 시작할 수 있다 | 완전 일치만, 상호·유형·차수만 반환 |
