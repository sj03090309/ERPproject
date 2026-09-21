# 검증 기록

검증일: 2026-09-22

이 기록은 로컬 코드와 격리된 시험 환경의 결과입니다. 운영 DB 적용, 실제 Supabase 인증, 공개 도메인, 독립 로그 저장소 또는 외부 모의해킹 완료를 뜻하지 않습니다.

## 이번 변경에서 확인한 결과

| 검증 | 결과 |
| --- | --- |
| `npm test` | 29개 통과. DB 권한, 금융기관 신규 가입 차단, 과거 은행 작업 종료, 은행 없는 개발 시드, 거래 확인, 정정 계보, 로컬 제출 ZIP 포함 |
| `npm run typecheck` | Next.js route type 생성과 TypeScript 검사 통과 |
| `npm run lint` | ESLint 통과 |
| `npm run check:secrets` | 저장소 비밀 패턴과 환경파일 검사 통과 |
| `npm run gateway:test` | Go 게이트웨이 테스트 통과 |
| `npm run test:browser` | Chromium 전체 흐름 통과 |
| `NAPUM_BROWSER_ENGINE=webkit npm run test:browser` | WebKit 전체 흐름 통과 |
| `npm run build` | Next.js 16.3.5 운영 빌드 통과 |

## 브라우저 흐름

1. 공급기업이 PDF·XLSX·HWPX 원본을 기기에 암호화 보관하고 동일 파일·변조·수정본을 구분합니다.
2. 품목·거래처·입출고를 기록하되 원문·품목명·단가·수량·암구문이 네트워크 요청에 포함되지 않는지 검사합니다.
3. 구매기업이 거래를 확인합니다.
4. 공급기업이 확인·원본 해시·현재 기록·만기 점검을 통과한 거래만 선택해 DOCX·CSV·JSON·manifest ZIP을 생성합니다.
5. ZIP에 수신기관 식별자가 없고 자동 전송하지 않는다는 안내가 있으며, 금융기관 로그인·수신함·API 호출이 없는지 확인합니다.
6. CSV 가져오기의 부분 성공, 응답 유실 후 동일 ID 재시도, 중복 거부, 정정 계보를 확인합니다.
7. Go 또는 DB가 중단되면 건강 상태가 실패하고 직접 RPC로 우회하지 않는지 확인합니다.

## DB 경계

- `0054`는 신규 `financial_institution` 기업 생성을 거부합니다.
- 과거 금융기관 계정은 모든 workspace 작업에서 `FEATURE_RETIRED`를 받습니다.
- `grant`, `revoke`, `read_grant`, `export_grant`는 호출 주체와 관계없이 종료됩니다.
- 기업의 `state` 응답에서 과거 제공 권한 목록을 제거합니다.
- 과거 기관·제공 이력은 자동 삭제하지 않고 감사·이관을 위해 보존합니다.

## 운영 반영 전 남은 확인

- 실제 Supabase에서 이메일 인증·TOTP 등록·분실 복구·세션 회수 시험
- 운영 DB TLS·네트워크 제한, 비밀 회전, 감사로그 독립 보관과 복구 훈련
- 실제 고객 파일과 회사 PC/NAS에서 용량·권한 유지·브라우저 재시작 시험
- Windows의 실제 Chrome/Edge와 macOS의 실제 Chrome/Safari 수동 확인
- 외부 취약점 진단과 모의해킹, 약관·보유기간·사고 통지 절차의 전문가 검토

PGlite 기반 DB와 브라우저 자동화는 실제 SQL 마이그레이션과 Go 프로세스를 사용하지만, 호스팅 사업자의 운영 설정과 실제 OS 브라우저 환경까지 보증하지 않습니다.
