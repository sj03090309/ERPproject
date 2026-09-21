# 보안·최적화 검토 기록 — 2026-09-22

## 결론

현재 코드는 이 프로젝트의 통제된 파일럿 범위에서 확인 가능한 주요 애플리케이션 경계를 통과했다.
다만 “취약점이 전혀 없다”는 뜻은 아니다. 운영 Supabase, 실제 배포망, 고객 기기, 백업 저장소와
외부 침투시험은 이 저장소만으로 검증할 수 없으므로 아래 잔여 위험을 출시 조건으로 유지한다.

## 이번에 수정한 취약점과 병목

| ID | 수준 | 발견 내용 | 수정 내용 | 검증 |
| --- | --- | --- | --- | --- |
| SEC-01 | 높음 | 탈취된 MFA 관리자 세션이 사업자번호 조회와 접근 중지·복구를 반복할 수 있었다. | DB 트랜잭션 안에서 관리자별 분당 제한을 적용했다. 콘솔 60회, 대상 조회 30회, 사고 변경 합산 12회, 관리자 변경 6회다. 최초 초과는 불변 감사 체인에 남는다. | 실제 마이그레이션 DB 테스트에서 조회·변경 제한과 감사 이벤트를 확인했다. |
| SEC-02 | 보통 | 정확한 회사 조회라도 구성원 계정 전체를 한 응답에 반환해 개인정보 노출량과 응답 크기가 회사 규모에 따라 커졌다. | 계정 DTO를 200건으로 제한하고 `memberCount`, `membersTruncated`를 반환한다. 초과 시 화면이 회사 전체 잠금을 우선하도록 안내한다. | 206명 회사가 정확히 200명만 반환하고 초과 상태를 표시하는 DB 테스트를 추가했다. |
| SEC-03 | 보통 | 익명·고객 사용자가 관리자 URL을 열어도 리다이렉트와 동시에 특권 콘솔 RPC 및 게이트웨이 상태 확인이 시작됐다. 데이터는 DB에서 거부됐지만 감사로그·DB·게이트웨이 자원을 소모할 수 있었다. | 세션·MFA·플랫폼 관리자 판정을 먼저 끝낸 뒤에만 콘솔을 호출한다. | 브라우저 테스트가 운영자 로그인 전 `platform_admin_console` 호출 0회를 단정한다. |
| SEC-04 | 보통 | 세션 RPC 오류와 예상 밖 DTO를 일부 타입 단언으로 통과시켜, 연결 오류가 신규 온보딩처럼 보일 수 있었다. | 플랫폼 관리자·세션 상태·프로필 DTO를 strict Zod로 검증하고, 신규 계정과 정지 계정을 DB가 명시적으로 구분하게 했다. 예상 밖 응답과 기존 계정의 프로필 오류는 재인증으로 닫힌다. | 타입검사, DB 테스트, Chromium·WebKit 로그인/역할 흐름으로 확인했다. |
| SEC-05 | 낮음 | 단순 정규식 IP 검사는 `999.999.999.999` 같은 값을 허용해 PostgreSQL `inet` 변환 오류를 만들 수 있었고 User-Agent 감사값에 상한이 없었다. | Node의 실제 IP 파서로 교체하고 User-Agent를 512자로 제한했다. 이 값들은 권한 판정에는 사용하지 않는다. | 타입검사·빌드와 전체 회귀 테스트를 통과했다. |
| PERF-01 | 높음 | 회사/사용자 접근 변경마다 같은 민감 대상 RPC를 다시 호출해 네트워크·DB 왕복과 개인정보 조회 감사 이벤트가 추가됐다. | 변경 RPC가 반환한 엄격한 DTO로 클라이언트 상태를 함수형 갱신한다. | 관리자 전체 흐름에서 대상 RPC가 5회에서 1회로 감소했다(80%). |
| PERF-02 | 보통 | 관리자 콘솔의 24시간 보안 집계가 보안 이벤트를 여러 번 스캔했고 최근 500건 체인은 행마다 이전 해시를 다시 찾았다. 회사 잠금 수도 회사별 함수를 호출했다. | 보안 집계 1회, 최근 501건 window 검사 1회, 회사별 최신 잠금 이벤트 집계 1회로 바꿨다. 대상 회사 보안 통계도 3회에서 1회로 합쳤고 대상·시각 인덱스를 추가했다. | 새 마이그레이션 전체 적용과 체인 무결성 회귀 테스트를 통과했다. 운영 데이터 `EXPLAIN ANALYZE`는 잔여 작업이다. |
| PERF-03 | 보통 | 중첩된 레이아웃과 페이지가 같은 요청에서 세션·MFA·프로필 RPC를 중복 실행했다. | 요청 범위 React `cache`로 세션 DTO를 한 번만 만들고, 테넌트 상태와 프로필 RPC를 병렬 시작한다. Supabase 클라이언트 자체는 요청마다 새로 만든다. | 설정 페이지 한 번의 서버 렌더에서 각 세션 RPC가 정확히 1회임을 브라우저 테스트가 단정한다. |
| PERF-04 | 낮음 | 독립적인 관리자 콘솔 DB 조회와 Go 게이트웨이 상태 확인이 순차 실행됐다. | 두 작업을 `Promise.all`로 병렬 실행한다. | 타입검사·브라우저 흐름·프로덕션 빌드를 통과했다. |

## 공격면별 확인 결과

### 인증·권한

- 브라우저는 publishable key와 사용자 세션만 사용한다. 런타임 앱에 `service_role` 키를 넣는 경로는 없다.
- 플랫폼 관리자는 고객 테넌트 구성원이 될 수 없고, 이메일 확인·AAL2·활성 관리자 상태를 DB가 다시 확인한다.
- 관리자 RPC는 `security definer`이지만 `search_path=''`이며 모든 객체를 스키마로 한정한다.
- 사고 대상은 사업자등록번호 완전 일치와 제한된 형식의 사건번호를 함께 요구한다.
- 관리자 조회·변경 helper는 `authenticated`에서 직접 실행할 수 없다.
- 회사 잠금은 다음 서버 요청부터 해당 회사의 `current_company_id()`를 없애므로 기존 세션도 업무 RPC를 통과하지 못한다.
- 회사 잠금을 풀어도 개별 중지 계정은 자동으로 복구하지 않는다.

### 웹·API

- 운영 CSP는 nonce와 `strict-dynamic`, `script-src-attr 'none'`, `object-src 'none'`, `frame-ancestors 'none'`을 사용한다.
- 저장소 앱 코드에는 `dangerouslySetInnerHTML`, 애플리케이션 `innerHTML`, `eval`, `new Function`, `document.write`, `javascript:` URL이 없다.
- `/api/workspace`는 설정된 정확한 Origin, Bearer 형식, 정확한 JSON Content-Type, 16 KiB 본문 상한, Zod operation allowlist, 고정 게이트웨이 URL, 14초 timeout을 적용한다.
- Go 게이트웨이는 공유키를 상수시간 비교하고 Supabase 사용자 조회로 토큰을 검증하며 issuer·audience·role·만료·AAL2를 확인한다. DB에는 제한된 `napum_gateway` 역할로만 접속한다.
- 메일 확인/재설정의 `next`는 세 개의 내부 경로 allowlist만 허용해 열린 리다이렉트를 막는다.
- 서버 액션 본문은 256 KiB로 제한했고 업무 원문·첨부는 서버 액션으로 보내지 않는다.

### 데이터·파일

- 상세 품목, 수량, 단가, 연락처, 계약조건과 원본은 브라우저에서 AES-256-GCM으로 암호화한다.
- 서버에는 거래 당사자, 합계금액, 날짜, 해시, 확인·정정 관계만 기록한다.
- 가져오기 파서는 XLSX 수식·외부 링크·ZIP 팽창, 위장 실행파일, 모호한 확장자와 과대 배치를 fail-closed로 거부한다.
- 감사 이벤트와 회사 잠금 이력은 append-only 트리거로 update/delete/truncate를 거부한다.
- 독립 감사 내보내기는 별도 최소 권한 역할과 이전 해시 기준점을 사용한다.

### 의존성

- 설치 버전: Next.js 16.3.5, React/React DOM 19.2.8, Supabase JS 2.116.0, Supabase SSR 0.12.7.
- `npm audit --omit=dev --audit-level=low`: 0건.
- `npm audit --audit-level=low`: 개발 의존성 포함 0건.
- `govulncheck v1.8.0 ./...`: 0건.
- `go test -race ./...`: 통과.
- 2026년 8월 Next.js의 Windows 서버 RCE와 AVIF 처리 RCE는 16.3.3에서 수정됐다. 현재 16.3.5는 해당 수정선보다 높다.
- `npm outdated`의 React 19.3, ESLint 10, TypeScript 7 등은 보안 경고가 아니라 새 버전이다. 호환성 검증 없이 일괄 올리지 않았다.

공식 근거:

- [Next.js August 2026 security release](https://nextjs.org/blog)
- [Windows-hosted server RCE advisory](https://github.com/vercel/next.js/security/advisories/GHSA-p293-qw3h-jr36)
- [AVIF image optimization RCE advisory](https://github.com/vercel/next.js/security/advisories/GHSA-2xp9-vwfh-vxw4)
- [Supabase production checklist](https://supabase.com/docs/guides/deployment/going-into-prod)
- [Supabase RLS guidance](https://supabase.com/docs/guides/database/postgres/row-level-security)

## 실행 증거

| 검사 | 결과 |
| --- | --- |
| `npm test` | 29/29 통과 |
| `npm run typecheck` | 통과 |
| `npm run lint` | 통과 |
| `npm run check:secrets` | 통과 |
| `npm run build` | 통과 |
| Chromium 전체 흐름 | 통과 |
| WebKit 전체 흐름 | 통과 |
| 실제 macOS Chrome 전체 흐름 | 통과 |
| DB 보안 회귀 | 8/8 통과, 전체 마이그레이션 포함 |
| Go race detector | 통과 |
| npm 런타임/전체 감사 | 각각 0건 |
| Go 취약점 검사 | 0건 |

브라우저 흐름은 로그인·역할 분리·로컬 암호화·원장 기록·구매기업 확인·제출 ZIP·관리자
정확대상 조회·회사 잠금/복구·계정 중지/복구·게이트웨이 장애 fail-closed를 실제 HTTP와
Go/PGlite 경계로 통과한다. 테스트 중 보이는 `counterparty_not_verified`는 미확인 상대방을
거부하는 의도된 음성 경로다.

프로덕션 bundle analyzer 기준 플랫폼 관리자 경로의 route entry JavaScript는 gzip 14,417바이트,
Next/React 공통 런타임을 포함한 최초 JavaScript 합계는 gzip 183,893바이트다. 큰 로컬 파일 처리
모듈은 관리자 경로에 포함되지 않았다.

## 운영에서 남은 위험과 출시 조건

1. 운영 Supabase 프로젝트가 연결되어 있지 않아 Security Advisor, Performance Advisor,
   `pg_stat_statements`, 실제 RLS/권한, Auth 설정, Vault 키 일치와 운영 데이터 쿼리 계획은 확인하지 못했다.
2. 실제 도메인의 WAF, TLS 종료, DB 네트워크 제한, 고정 egress, 보안로그 외부 보존과 경보는
   인프라 증거가 필요하다. 코드에 절차만 있다고 적용 완료로 보지 않는다.
3. 이 호스트에서 Chromium·WebKit과 설치된 macOS Chrome은 시험했다. 실제 Safari 앱 자동화,
   Naver Whale, Windows 호스트는 현재 환경에 없으므로 직접 시험하지 못했다. Whale은 Chromium 계열이어도
   동일 제품으로 간주하지 않으며, Windows는 Next.js 패치선 확인과 빌드 성공만으로 실제 실행시험을 대신하지 않는다.
4. 운영 데이터 분포가 없으므로 새 SQL의 실측 p95/p99와 `EXPLAIN (ANALYZE, BUFFERS)`는 없다.
   운영 복제본이 아닌 익명화된 스테이징 데이터로 목표 트래픽을 시험해야 한다.
5. 관리자 세션이 탈취되면 분당 제한 안의 변경은 가능하다. Auth 세션 회수, TOTP 초기화,
   관리자 비활성화와 독립 감사 경보를 운영 절차로 연결해야 한다.
6. 브라우저 확장·악성코드·잠금 해제 후의 메모리 탈취는 웹 코드만으로 제거할 수 없다.
   고객 기기의 MDM, 디스크 암호화, 화면 잠금, EDR과 확장 정책이 필요하다.
7. 200명을 넘는 회사의 특정 201번째 이후 계정은 일반 관리자 화면에서 직접 제어하지 않는다.
   긴급 시 회사 전체를 먼저 잠그고 별도 승인된 조사 절차를 사용한다.
8. 외부 전문 모의해킹, 실제 국세청 성공/실패, 대용량 복구 훈련과 장기 부하시험은 아직 증거가 없다.

따라서 현재 판단은 **이 코드베이스와 로컬 통합 환경에서 확인 가능한 경계는 통과했지만, 운영 환경
증거가 갖춰질 때까지 공개 서비스 전체가 무취약·출시 완료라고 표현하지 않는다**이다.
