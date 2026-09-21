> 보안 개편 전 구조의 보존 기록입니다. 현재 구현·운영 지침은 프로젝트 README와 보안 문서를 따릅니다.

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
- [x] **사업자등록번호 소유 검증** — 국세청 진위확인 API 연동, 검증 강제 지점은 DB 안에 있다
- [x] **알림 메일** — 초대·납품 확인 요청·열람 요청, 수신자 주소는 DB 밖으로 나오지 않는다
- [x] **세금계산서 대조** — 양쪽이 올린 국세청 승인번호가 일치하면 납품 확인이 자동 성립
- [x] **회귀 테스트** — 보안 경계 94개 단정 (`supabase/tests/security_assertions.sql`)
- [x] **만료 스케줄** — `pg_cron` 10분 간격 상태 정리
- [ ] 배포(Vercel)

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
| 해시 대조 결과를 클라이언트가 주장할 수 없다 | 대조를 `record_transfer_verification` 안에서 수행 (수신 기업만 호출 가능) |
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
| 국세청 진위확인 없이는 기업을 만들 수 없다 | `bootstrap_company_and_owner` 가 서버 전용 키로 서명된 토큰을 요구 |
| 검증 토큰을 남이 쓰거나 수명을 늘릴 수 없다 | 호출자 `auth.uid()` 와 만료시각이 서명 대상에 포함 |
| 진위확인 '성공' 기록을 위조할 수 없다 | `record_business_verification_attempt` 가 `matched` 에만 토큰을 요구 |
| 진위확인 기록과 개업일자는 사후 변경 불가 | `app.companies_guard` + 시도 기록 테이블 append-only |
| 알림 수신자 주소는 어떤 테넌트도 볼 수 없다 | `notification_outbox` 정책 0개 + 앱 롤 권한 전부 회수 |
| 알림 발송 실패가 본래 작업을 되돌리지 않는다 | 트리거와 발송 함수에서 예외를 가둔다 |
| 세금계산서 역할은 자사 사업자등록번호로 고정된다 | `app.tax_invoices_guard` (공급자가 매입 자리에 설 수 없다) |
| 공급자 혼자서는 세금계산서로 확인을 만들 수 없다 | `register_tax_invoice` 가 상대가 올린 매출계산서와의 일치를 요구 |
| 승인번호는 작성일자와 맞아야 한다 | CHECK 제약 + RPC 검사 (앞 8자리 = 작성연월일) |
| 대조가 끝난 세금계산서는 증거다 | 가드(수정·삭제 차단) + RLS DELETE 정책의 `matched_at is null` |
| 한 납품이 두 장의 계산서에 잡히지 않는다 | `tax_invoice_matches` 의 `unique (inventory_transaction_id)` |
| 세금계산서 ↔ 납품 연결은 사후 변경 불가 | `app.tax_invoice_matches_guard` (UPDATE·DELETE 전면 차단) |
| 원장이 참조하는 품목·거래처는 삭제 불가 | FK + 서버 액션의 사전 확인(이유를 알려 주기 위해) |
| 가입 여부를 대량으로 훑을 수 없다 | `lookup_company_by_business_number` 시간당 30회 + 조회 자체를 감사 기록 |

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

94개 단정이 다음을 확인한다: 테넌트 격리 · 자가 확인/검증 차단 · 재고 부족 거부 ·
확인·해시 등록 후 원장 불변 · 감사 로그 append-only · 열람 범위 검증 · 최소 정보 공개 ·
봉인 전달 방향·범위·경로·재검증 차단 · salt/기업유형 불변 · 거래처 자동 연결 ·
초대 이메일 일치 · anon 권한 0 · **사업자등록 진위확인 우회 차단**(토큰 없음/위조/타인 토큰/
만료/만료 연장/다른 개업일자) · 진위확인 기록 불변 · append-only 가 계정 삭제를 막지 않음 ·
**알림 수신자 주소 비공개**(아웃박스·수신자 조회·발송 함수 모두 앱 롤에서 차단) · 중복 발송 방지 ·
**세금계산서 역할 사칭 차단**(공급자가 남의 자리에서 매입계산서를 만들 수 없다) ·
승인번호·작성일자 정합성 · 공급자 단독으로는 확인이 성립하지 않음 · 대조된 계산서 불변 ·
**월합계 대조**(한 장이 납품 3건을 덮음 · 같은 납품이 두 장에 잡히지 않음 · 중복 집계 없음).

알림 테스트는 메일을 실제로 보내지 않는다. pg_net 은 요청을 큐 테이블에 넣으므로
`BEGIN … ROLLBACK` 안에서는 발송 자체가 취소된다(확인함: 롤백 후 응답 행 0건).

이 테스트는 국세청 API 를 호출하지 않는다. 확인하는 것은 "검증이 DB 에서 강제되는가"이며,
토큰은 `app.business_verification_token()` 으로 직접 만들어 넣는다(그 함수는 `authenticated`
에게 revoke 되어 있으므로, 테스트도 role 을 바꾸기 전에 미리 만들어 둔다).

**CI.** `.github/workflows/ci.yml` 이 매 푸시마다 타입·린트·빌드를 돌린다.
보안 단정은 `SUPABASE_DB_URL` 비밀값이 있을 때만 돌고, 없으면 건너뛴다(포크한 사람의
CI 가 빨간불로 시작하지 않게). 이 연결 문자열은 `auth.users` 에 픽스처를 만들 수 있는
권한이 필요하므로 **운영 DB 가 아니라 Supabase 브랜치 DB** 를 가리켜야 한다.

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

### 사업자등록 진위확인은 왜 DB 가 강제하는가

`bootstrap_company_and_owner` 는 `authenticated` 에게 EXECUTE 가 열려 있다. 즉 로그인한
사용자는 `POST /rest/v1/rpc/bootstrap_company_and_owner` 로 이 함수를 직접 호출할 수 있고,
Next.js 서버 액션은 통째로 건너뛸 수 있다. 검증을 애플리케이션에만 두면 우회 가능한 장식이 된다.

그래서 검증 결과를 **서명된 토큰**으로 만들어 DB 가 직접 확인한다.

```
브라우저 → 서버 액션 → 국세청 진위확인 API
                         valid=01 인 경우에만
                       ↓
              HMAC-SHA256(서버 전용 키,
                'nts.v1|사업자등록번호|개업일자|대표자명|user_id|만료시각')
                       ↓
        bootstrap_company_and_owner(…, token, expires_at)
                       ↓
              DB 가 같은 키로 다시 계산해 대조 → 불일치면 거부
```

- 서명 키는 **Supabase Vault** 에 있고 `anon`·`authenticated` 는 vault 에 접근할 수 없다.
  따라서 클라이언트는 토큰을 만들 수 없다.
- 서명 대상에 **호출자 user_id** 가 들어가므로 남의 토큰을 주워 쓸 수 없다.
- 서명 대상에 **만료시각**이 들어가므로 만료를 늘려 재사용할 수 없다(수명 상한 1시간).
- 토큰은 서버 액션 안에서 만들어 바로 소비된다. 클라이언트로 내려가지 않는다.

**이 API 가 증명하는 것과 증명하지 않는 것.** 국세청 진위확인은 "사업자등록번호 + 개업일자 +
대표자명" 조합이 국세청 등록 정보와 일치하는지만 답한다. 호출자가 그 기업의 직원임을
증명하지는 않는다. 완전한 소유 증명에는 사업자등록증 확인이나 공동인증서가 추가로 필요하다.
이 단계에서 막히는 것은 "아무 번호나 적어서 가입"이며, 그것만으로도 거래처 자동 연결과
납품 확인 요청이 엉뚱한 기업에 붙는 사고는 사라진다.

**시도 기록.** 성공·실패 모두 `business_verification_attempts` 에 남는다(append-only).
같은 번호에 실패가 쌓이는 것은 사칭 시도의 신호이므로, 그 번호의 **실제 소유 기업도**
자기 화면에서 그 기록을 볼 수 있다. 한 계정당 시간당 10회로 제한한다 —
국세청 API 의 일일 호출 한도를 한 사람이 소진시키지 못하게 하기 위해서다.

**필요한 환경 변수** (둘 다 서버 전용, 클라이언트 번들에 들어가면 빌드가 실패한다)

| 이름 | 값 |
| --- | --- |
| `NTS_BUSINESS_VALIDATION_API_KEY` | 공공데이터포털 "사업자등록정보 진위확인" 일반 인증키 |
| `BUSINESS_VERIFICATION_SECRET` | 토큰 서명 키. Vault 의 `business_verification_hmac_key` 와 **같은 값** |

Vault 등록은 SQL Editor 에서 한 번 수행한다.

```sql
select vault.create_secret(
  '<64자 이상 난수>', 'business_verification_hmac_key', '사업자 진위확인 토큰 서명 키');
```

키가 없으면 기업 등록이 전부 실패한다(fail-closed). 의도한 동작이다.

### 알림 메일은 왜 DB 안에서 보내는가

초대·납품 확인 요청·열람 요청은 상대 기업이 화면에 들어와야만 알 수 있다. 메일로 알리려면
상대 기업 관리자의 주소가 필요한데, `users` 는 RLS 로 자사 테넌트만 보인다.

그 제약을 애플리케이션에서 풀려면 "상대 기업 관리자 이메일" 조회 경로를 열어야 하고,
그러면 **이메일 수집 경로**가 생긴다 — 아무 사업자등록번호로 거래처를 만들고 출고를 한 건
찍은 뒤, 그 회사 관리자 주소를 긁어갈 수 있다.

그래서 수신자 결정과 발송을 DB 안에서 끝낸다.

```
RPC/트리거 ─→ app.enqueue_notification()
                 ├─ 수신자: app.company_admin_emails()   (앱 롤 EXECUTE 없음)
                 ├─ 설정:   Supabase Vault               (앱 롤 접근 불가)
                 └─ 발송:   net.http_post → Resend       (평문 본문은 DB→제공자 직송)
             notification_outbox : RLS 정책 0개 + 앱 롤 권한 전부 회수
```

애플리케이션이 알 수 있는 것은 `notification_delivery_enabled()` 가 돌려주는
**설정됨/미설정 불리언 하나**뿐이다. 주소도, 본문도, 키도 앱으로 내려오지 않는다.

**설정 방법.** Next.js 환경변수를 건드리지 않는다. Vault 에 값 하나만 넣으면 그 순간부터
발송이 시작된다(재배포 불필요).

```sql
select vault.create_secret(
  '{"api_key":"re_xxx","from":"매출채권 증빙 플랫폼 <noreply@example.com>","base_url":"https://example.com"}',
  'notification_config', '알림 메일 발송 설정');
```

설정이 없으면 알림은 `skipped` 로 기록되고 **본래 작업은 그대로 성공한다.** 초대나 확인
요청이 메일 때문에 실패하면 안 되기 때문이다. 발송 자체가 실패해도 마찬가지다 —
트리거와 발송 함수가 예외를 가둔다.

**중복 방지.** 납품 건마다 메일이 나가면 스팸이 된다. 같은 공급사에 대한 확인 요청은
1시간에 한 통으로 묶는다(`dedupe_key`). 열람 요청은 건마다 판단이 필요하므로 묶지 않는다.

**트랜잭션 안전성.** `pg_net` 은 요청을 큐 테이블에 넣으므로, 초대 생성이 롤백되면 메일도
나가지 않는다. 회귀 테스트가 `BEGIN … ROLLBACK` 안에서 도는데도 메일이 발송되지 않는 이유다.

**비동기 응답.** 발송 결과는 `net._http_response` 에 나중에 들어온다.
`pg_cron` 이 5분마다 `app.reconcile_notifications()` 를 돌려 `sent` / `failed` 로 확정한다.

**제공자.** 현재 Resend 를 쓴다. 바꾸려면 `app.enqueue_notification` 의 URL·헤더·본문
세 곳만 고치면 된다. 도메인 인증(SPF/DKIM)은 Gmail·Yahoo·Microsoft 의 발신자 요구사항이라
어느 제공자를 쓰든 필요하다.

### 세금계산서 대조는 왜 '상대방 확인'과 같은 무게인가

납품 확인은 구매기업이 화면에 들어와 버튼을 눌러야 성립한다. 현실에서는 그 한 번이 잘
일어나지 않아, 멀쩡한 채권이 '확인 대기'로 남고 심사에 쓰지 못한다.

그런데 두 회사는 이미 같은 일을 하고 있다 — 전자세금계산서다. 공급자는 매출세금계산서를,
구매기업은 매입세금계산서를 각자 회계 처리하고, 둘은 국세청이 부여한 **같은 승인번호**를 가진다.

```
공급자   매출세금계산서 등록 ─→ 자사 원장의 출고와 대조 (거래처 BRN · ±15일 · 금액)
                                  └ 후보가 정확히 하나일 때만 연결
구매기업 매입세금계산서 등록 ─→ 같은 승인번호의 매출계산서와 전 항목 대조
                                  승인번호 · 작성일자 · 공급가액 · 세액 · 양쪽 BRN
                                  └ 전부 일치 → 납품 확인 성립 (tax_invoice_match)
```

**왜 위조할 수 없는가.** 세 겹이다.

1. 가드가 매입계산서의 공급받는자를 **자사 사업자등록번호로 고정**한다. 공급자는 자기가 판
   거래의 매입계산서를 만들 수 없다. (자기가 *산* 거래의 매입계산서는 당연히 정상이다)
2. 그러면 공급자가 구매기업 번호로 가짜 계정을 만들면? **0034 의 국세청 진위확인이 막는다.**
   이 기능의 무결성은 사업자등록번호 소유 검증 위에 서 있다.
3. 확인이 성립하면 채권을 인정하는 쪽은 구매기업 자신이다. 허위 확인의 동기가 없다.

**하지 않는 것.** 국세청 원본과의 직접 대조는 하지 않는다. 국세청은 전자세금계산서 조회를
공공데이터포털로 개방하지 않으며, 민간 중개 서비스(팝빌·CODEF 등) 연동이 필요하다.
대신 (a) 승인번호의 내부 정합성 — 앞 8자리가 작성연월일과 같아야 한다 — 과
(b) 양쪽이 독립적으로 제출한 값의 일치를 근거로 삼는다.

금융기관에는 확인 근거가 그대로 전달된다(`confirmation_method`). 상대방이 직접 누른 확인과
세금계산서 대조로 성립한 확인을 구분해서 판단할 수 있다.

**월합계 세금계산서.** 실무에서 가장 흔한 형태는 한 달치 납품을 한 장으로 묶는 것이다.
작성일자는 그 달의 말일이고 공급가액은 그 달 납품의 합계다. 그래서 연결을 별도 테이블
(`tax_invoice_matches`)로 빼, 한 계산서가 여러 납품을 가리킬 수 있게 했다. 1:1 은 그 구조의
특수한 경우다.

매칭은 둘 중 하나만 성립하면 연결한다.

1. **단건 정확 일치** — 작성일자 ±15일 안에 금액이 같은 미매칭 출고가 *정확히 하나*
2. **월합계** — 작성일자가 속한 달의 미매칭 출고 *전체 합*이 공급가액과 같음

부분집합 합(어느 몇 건을 고르면 합이 맞는가)은 풀지 않는다. 조합이 폭발하고, 무엇보다
**기계가 임의로 고른 묶음은 증빙이 될 수 없다.** 후보가 애매하면 연결하지 않고
'대조 안 됨'으로 남겨 사람이 판단하게 한다.

한 납품이 두 장에 잡히면 이중 증빙이 되므로, 연결 테이블에 `unique (inventory_transaction_id)`
를 걸어 DB 가 막는다. 채권 요약도 계산서가 아니라 연결 테이블을 거쳐 집계한다 —
계산서를 직접 조인하면 한 장에 세 건이 붙은 경우 금액이 부풀어 오른다.

### 비밀번호 재설정 — 왜 token_hash 인가

재설정 링크의 일회용 토큰을 세션으로 바꾸는 방법이 둘 있다.

| 방식 | 링크에 들어가는 것 | 제약 |
| --- | --- | --- |
| PKCE (`code`) | `?code=...` | code verifier 가 **요청을 보낸 브라우저**의 쿠키에 있다. 데스크톱에서 요청하고 휴대폰에서 메일을 열면 실패한다. |
| `token_hash` | `?token_hash=...&type=recovery` | 기기 제약이 없다. SSR 환경의 권장 방식이다. |

`/auth/confirm` 라우트는 **둘 다** 받는다. 템플릿을 바꾸지 않은 환경에서도 재설정이
동작하게 하되(같은 브라우저 한정), 권장 경로를 쓰려면 한 번만 설정하면 된다.

**한 번 해 두면 되는 설정** — Supabase 대시보드 → Authentication → Email Templates →
**Reset Password** 에서 링크를 이렇게 바꾼다.

```
{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=recovery&next=/reset-password
```

`next` 는 열린 리다이렉트를 막기 위해 라우트 안의 화이트리스트로만 허용된다.

이 메일만은 Supabase Auth 가 보낸다. 알림 메일은 우리가 DB 에서 직접 보내지만(위 절 참고),
재설정 링크에는 Auth 가 발급하는 일회용 토큰이 들어가야 하므로 그쪽 경로를 써야 한다.

**가입 여부를 알려 주지 않는다.** 등록되지 않은 주소를 넣어도 같은 문구를 돌려준다.
그러지 않으면 이 화면이 가입 여부 확인 도구가 된다.

### 알림 재시도 — 중복 발송을 어떻게 피하는가

발송 실패를 그냥 두면 초대 메일이 조용히 사라진다. 그런데 무턱대고 재시도하면 같은 메일이
두 번 갈 수 있다. 그래서 실패를 두 종류로 나눈다.

| 상태 | 뜻 | 재시도 |
| --- | --- | --- |
| `failed` | 제공자가 명확히 거절했거나 요청 자체가 실패했다 | 한다 (최대 3회, 5분 → 30분 백오프) |
| `unknown` | 응답을 확인하지 못했다 (이미 나갔을 수 있다) | **하지 않는다** |
| `skipped` | 발송 설정이 없다 | 하지 않는다 |

영구 실패(401 인증 실패 · 422 잘못된 주소 · 403 차단)는 다시 보내도 같은 결과이므로
응답 코드로 걸러낸다. 최초 발송과 재시도는 `app.dispatch_notification` 한 곳을 쓴다 —
두 경로로 두면 한쪽만 고쳐진다.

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

### 기능
- **알림 메일에는 도메인이 필요하다**: 발송 계층은 완성되어 있으나, 실제로 보내려면 본인
  도메인의 DNS 인증(SPF/DKIM)이 있어야 한다. 2024년 2월 Gmail·Yahoo, 2025년 5월 Microsoft 가
  발신자 인증을 의무화했기 때문이며 제공자와 무관하다. 설정 전까지 알림은 `skipped` 로 기록되고
  화면에 "알림 메일이 발송되지 않습니다"가 표시된다.
- **비밀번호 재설정은 메일 템플릿 설정이 필요하다**: 기본 템플릿으로도 동작하지만
  같은 브라우저에서만 열 수 있다. 위 '비밀번호 재설정' 절의 한 줄 설정을 권장한다.
- **세금계산서 부분집합 매칭 미지원**: 한 달 납품 중 *일부*만 묶은 계산서는 대조되지 않는다.
  단건 정확 일치와 월 전체 합계만 시도한다(의도된 선택 — 기계가 임의로 고른 묶음은
  증빙이 될 수 없다). 그런 경우는 '대조 안 됨'으로 남아 사람이 판단한다.
- **국세청 원본 대조 미연동**: 국세청이 전자세금계산서 조회를 공공데이터포털로 개방하지 않아,
  민간 중개 서비스(팝빌·CODEF 등) 유료 연동이 필요하다. 현재는 양쪽 제출값의 일치를 근거로 한다.

### 사업자등록 진위확인의 한계
- **소유 증명이 아니다**: 국세청 API 는 "사업자등록번호 + 개업일자 + 대표자명" 조합의 일치만
  확인한다. 이 셋은 거래명세서·세금계산서에 적혀 있는 값이므로, 거래 관계에 있는 사람은 알 수 있다.
  실제 소유를 확인하려면 사업자등록증 사본 검토나 공동인증서가 추가로 필요하다.
- **일일 호출 한도**: 공공데이터포털 개발계정은 일일 호출 수에 제한이 있다. 계정당 시간당 10회로
  막아 두었으나, 가입이 몰리면 한도에 닿을 수 있다. 운영 전에 활용신청 등급을 올려야 한다.
- **서명 키 회전 절차 없음**: `BUSINESS_VERIFICATION_SECRET` 과 Vault 값을 동시에 바꿔야 하며,
  그 사이에 진행 중이던 가입은 실패한다(최대 15분). 무중단 회전은 키 버전 병행 검증이 필요하다.
- **시드 데이터는 검증을 거치지 않는다**: `seed.sql` 의 사업자등록번호는 가상의 번호이므로
  postgres 권한으로 토큰을 직접 만들어 넣는다. 그 사실이 `business_verification_attempts` 에
  기록으로 남는다.

### 운영
- **비밀키 보관은 파일 다운로드 방식**: 금융기관이 키쌍을 만들면 비밀키 JSON 을 내려받아
  직접 보관한다. 운영에서는 HSM·외부 KMS 연동을 검토해야 한다. 비밀키를 서버로 보내는 경로가
  생기면 이 시스템의 전제가 무너진다.
- **큰 원본 처리**: 봉인 전달은 브라우저 → Storage 직접 업로드이므로 Server Action 본문 한도와
  무관하지만, 버킷 한도(50MB)를 넘는 문서는 분할 업로드 경로가 필요하다.
- **고아 블롭은 찾을 수만 있고 자동 삭제되지 않는다**: 업로드 성공 후 DB 등록이 실패하면
  아무도 읽을 수 없는 암호문이 버킷에 남는다. `app.orphan_storage_objects()` 로 목록을
  뽑을 수 있지만 삭제는 하지 않는다 — `storage.objects` 행만 지우면 뒤의 실제 파일이
  남기 때문에 Storage API 를 거쳐야 하고, 그러려면 `service_role` 키가 필요하다.
  이 애플리케이션은 그 키를 쓰지 않는다는 전제로 만들어졌으므로, 전제를 깨는 자동 삭제
  대신 관측 가능하게 만드는 쪽을 택했다. 운영자가 목록을 보고 대시보드·CLI 로 지운다.
- **원장을 작성한 계정은 삭제할 수 없다**: `inventory_transactions.created_by` 의 FK 가 삭제를
  막는다. 거래 기록의 작성자를 남기려는 의도지만, 계정 삭제 요청이 오면 별도 처리가 필요하다.
  (append-only 트리거가 계정 삭제를 막던 문제는 0036 에서 해소했다 — 아래 참고)
- **Supabase Auth 권장 설정**: 유출된 비밀번호 차단(HaveIBeenPwned 연동)은 Pro 요금제가 필요해
  비활성 상태다. 나머지 정책(최소 길이·문자 종류)은 적용되어 있다.
- **`net.http_post` 의 PUBLIC 권한**: pg_net 을 켜면 이 함수에 PUBLIC EXECUTE 가 붙는다
  (Supabase 기본값). 함수 소유자가 `supabase_admin` 이라 `postgres` 권한으로는 회수할 수 없다.
  다만 `net` 스키마는 PostgREST 노출 대상이 아니므로 REST API 로는 호출할 수 없다
  (확인: `POST /rest/v1/rpc/http_post` → 404 PGRST202).
- **DB 소유자(`postgres`) 통제**: 트리거는 테이블 소유자가 비활성화할 수 있다.
  감사 로그의 불변성을 운영 환경에서 완결하려면 소유자 접속 자체를 별도로 통제해야 한다.

### append-only 와 계정 삭제 (0036)

문장(statement) 단위 트리거는 **대상 행이 0건이어도** 문장마다 발동한다. FK 의 참조 동작
(`ON DELETE SET NULL` / `CASCADE`)도 결국 그 테이블에 대한 UPDATE/DELETE 문장이므로,
append-only 로 보호된 테이블을 가리키는 사용자 FK 가 있으면 **계정 삭제가 영구히 막힌다.**
실제로 `audit_logs` 때문에 `auth.users` 행을 지울 수 없는 상태였다.

0036 에서 `audit_logs.actor_id` 와 `business_verification_attempts.attempted_by` 의 FK 를
제거하고 uuid 컬럼만 남겼다. 이것이 감사 기록의 성질에도 더 맞다 — 감사 로그는 "그 시점에
누가 했는지"를 적는 역사 기록이고, 나중에 계정이 지워졌다고 그 사실이 달라지지 않는다.
`ON DELETE SET NULL` 은 오히려 계정 삭제를 빌미로 행위자 정보를 지우는 동작이다.
개인정보는 `users` / `auth.users` 에 있고 그쪽은 정상적으로 삭제되므로, 남는 uuid 는
그 자체로 누구인지 알 수 없는 가명 값이 된다.

### 의도된 `SECURITY DEFINER` 함수 10개

Supabase 보안 린터가 이들을 경고로 표시하는 것은 예상된 동작이며, 각각 RLS 로 표현할 수 없는
경계를 함수 내부에서 강제한다.

| 함수 | DEFINER 인 이유 | 내부 가드 |
| --- | --- | --- |
| `bootstrap_company_and_owner` | `companies` 에 INSERT 정책이 없다(기업 생성 유일 경로) | **국세청 진위확인 토큰 검증**, 이미 프로필이 있으면 거부, 번호 중복 거부 |
| `record_business_verification_attempt` | 시도 기록 테이블에 INSERT 정책이 없다(위조 방지) | 온보딩 중에만, 시간당 10회, `matched` 는 토큰 필수 |
| `accept_invitation` | 합류 전에는 소속이 없어 RLS 로 매칭할 수 없다 | auth 이메일 = 초대 이메일, 만료·중복 검사 |
| `get_my_invitations` | 같은 이유 | auth 이메일로만 필터 |
| `get_approved_evidence` | 금융기관에 행 접근권을 주지 않고 컬럼을 좁히기 위해 | 요청자 일치 + APPROVED + 만료 검사 |
| `get_evidence_inbox` | 커밋먼트(다른 테넌트 소유)를 수신 기업에 보여야 한다 | 수신 기업으로 필터, 만료 시 봉인 키 제거 |
| `record_transfer_verification` | 대조 대상 해시가 발신 기업 소유다 | 수신 기업 일치 + 1회 기록 |
| `lookup_company_by_business_number` | 관계 없는 기업을 찾아야 연결을 시작할 수 있다 | 완전 일치만, 상호·유형·차수만 반환 |
| `register_tax_invoice` | 상대 테넌트의 매출계산서와 대조해야 한다 | 역할·자사 BRN 일치, 전 항목 일치 시에만 확인 성립 |
| `notification_delivery_enabled` | Vault 설정 유무를 확인해야 한다 | 불리언만 반환 (주소·키 노출 없음) |

`app` 스키마의 진위확인 함수(`business_verification_secret` / `_token` / `_token_matches`)는
`anon`·`authenticated`·`service_role` 모두에서 EXECUTE 를 회수했다. 서명 키에 닿는 경로가
애플리케이션 롤에는 존재하지 않는다.
