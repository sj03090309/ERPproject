# 모아크 iOS 앱

웹 서비스와 같은 서버·같은 보안 경계를 쓰는 SwiftUI 네이티브 앱입니다. 외부 Swift 패키지를 쓰지 않습니다.

## 화면

| 탭 | 내용 |
| --- | --- |
| 홈 | 장부형 합계(이중 밑줄)와 숫자 두 줄, 지금 할 일, 최근 8주 납품 추이, 거래 확인 현황, 최근 거래 |
| 장부 | 기기 암호화 보관함: 입출고·품목·거래처·원본, 출고의 서버 등록·정정·취소 |
| 거래 확인 | 상대방 확인 목록·상세, 구매기업의 확인·이의 기록, 정정 이력, 보이는 목록의 엑셀용 CSV 공유, (협력사) 제출 자료 ZIP |
| 설정 | 계정, Face ID 열기, 암호화 백업, 이용 기록, 구성원 권한(관리자), 로그아웃 |

탭 순서와 홈 구성은 웹(홈 · 입출고 · 거래 확인 · 제출 자료)과 같습니다. 역할·회사 유형과 관계없이 같은 메뉴를 쓰며, 할 수 있는 작업(예: 제출 파일 생성은 관리자)만 권한에 따라 다릅니다.

계정 만들기·기업 진위확인(국세청)·초대 수락·플랫폼 관리자 기능은 웹에서만 제공합니다. 앱은 해당 화면으로 안내합니다.

## 서비스 공지

운영자가 관리자 화면에서 올린 공지(점검·장애·전체 긴급 중지 안내)를 로그인·업무·중지 화면 맨 위 한 줄로 보인다. 앱을 켤 때, 다시 앞으로 올 때(1분 간격),
화면 판정이 바뀔 때 `platform_notice` 를 로그인 없이 묻는다(publishable 키는 `apikey` 헤더에만). 닫으면 앱을 다시 켤 때까지 같은 공지는 숨긴다.
로컬 iOS 스택에서는 `MOARC_STACK_NOTICE="문구" npm run ios:stack` 으로 시험 공지를 띄울 수 있다.

## 보안 경계 (웹과 같음)

| 항목 | 앱의 동작 |
| --- | --- |
| 로그인·MFA | Supabase Auth 에 직접 요청(비밀번호·TOTP). 세션은 "로그인 유지"를 고른 경우에만 키체인(`ThisDeviceOnly`)에 저장 |
| 업무 요청 | `POST {사이트}/api/workspace` (Bearer + 사이트 Origin) → Next.js 검사 → Go 게이트웨이 → DB. 앱은 게이트웨이·DB 에 직접 연결하지 않음 |
| 권한 판정 | `security_session`·`platform_admin_session`·`security_profile` RPC 를 웹과 같은 순서로 호출. 로그인 수명(비활동 30분·최대 8시간)은 DB 가 판정 |
| 기기 보관함 | 웹 `napum-vault-v2` 와 같은 형식(PBKDF2-SHA256 60만 회 → AES-256-GCM, 같은 AAD). 앱 보관함 백업을 웹에서, 웹 백업을 앱에서 복구 가능 |
| 서버로 가는 거래 정보 | 구매기업 사업자번호·금액·날짜·정정 관계·`documentHash`·원본 해시만. 품목·수량·단가·연락처·원본·암구문은 기기 밖으로 나가지 않음 |
| 저장 위치 | 앱 컨테이너(데이터 보호 Complete), iCloud·기기 백업 제외. 복구 사본은 사용자가 만든 암호화 백업 파일 |
| 자동 잠금 | 백그라운드 전환 즉시, 활동 없는 5분 후 보관함 잠금(메모리 키 제거). 앱 전환기 화면 가림 |
| Face ID | 선택 사항. 보관함 키를 `biometryCurrentSet` 키체인 항목에 저장. 생체 등록이 바뀌면 무효 |
| 네트워크 | 쿠키·캐시 없는 세션, 리다이렉트 차단, TLS 1.2 이상. Release 는 HTTPS 만 허용 |

앱에는 publishable key 만 들어갑니다. `service_role`·`sb_secret_` 키, 게이트웨이 공유키, DB 비밀번호는 들어가지 않으며 `npm run ios:configure` 가 이를 검사해 거부합니다.

## 준비

Xcode 27 이상, `brew install xcodegen`.

```sh
npm run ios:configure                 # Debug = 로컬 iOS 스택, Release = 운영(.vercel/.env.production.local)
npm run ios:project                   # ios/Moarc.xcodeproj 생성 (Git 제외)
open ios/Moarc.xcodeproj
```

`ios/Config/Shared.xcconfig` 의 `MOARC_BUNDLE_ID`·`MOARC_DEVELOPMENT_TEAM` 을 App Store Connect 에 등록한 값으로 바꿔야 실기기·배포 빌드가 서명됩니다.

### Debug 대상

| 명령 | 연결 대상 | 외부 접속 |
| --- | --- | --- |
| `npm run ios:configure` | 로컬 iOS 스택(127.0.0.1:3109, 인증 어댑터 :55329) | 없음 |
| `npm run ios:configure -- test-server` | 로컬 테스트 서버(127.0.0.1:3000) + 테스트 Supabase | 테스트 프로젝트만 |

Debug 설정은 테스트 Supabase 가 아니면 만들지 않습니다. Release 빌드는 운영 설정이 아니면 빌드 단계에서 실패합니다.

## 로컬 iOS 스택

외부 Supabase 에 접속하지 않고 실제 SQL 마이그레이션(PGlite)·실제 Go 게이트웨이·Next.js `/api/workspace` 를 루프백에서 띄웁니다. Auth·프로필 응답만 시험용 어댑터입니다(`tests/browser-flow.mjs` 와 같은 방식).

```sh
npm run ios:stack
```

| 계정 | 회사 | 확인할 것 |
| --- | --- | --- |
| `supplier@test.local` | (주)한빛정밀 · 협력사 관리자 | 보관함·출고 등록·제출 ZIP |
| `staff@test.local` | (주)한빛정밀 · 담당자 | 추가 인증 등록(인증번호 `123456`) |
| `buyer@test.local` | 대성모빌리티(주) · 구매기업 | 거래 확인·이의 |
| `operator@test.local` | 플랫폼 관리자 | 웹 이용 안내 화면 |

비밀번호는 아무 값이나 됩니다(어댑터가 검사하지 않음). 이 스택은 호스팅 MFA·키 회전·인증서를 증명하지 않습니다. Debug 빌드의 로그인 화면에만 계정 목록이 나오며 Release 바이너리에는 포함되지 않습니다.

## 시험

```sh
npm run ios:fixtures                          # 웹 코드로 시험 자료(백업·기대값) 생성
xcodebuild -project ios/Moarc.xcodeproj -scheme Moarc -destination 'platform=iOS Simulator,name=iPhone 17' \
  TEST_RUNNER_MOARC_FIXTURE_OUT=$PWD/ios/build/fixture-out test
node scripts/ios-vault-fixtures.mjs verify ios/build/fixture-out   # iOS 가 만든 백업을 웹 코드로 검증
```

| 시험 | 확인 내용 |
| --- | --- |
| `VaultCompatibilityTests` | 웹 백업 복호화·원본 해시, 웹과 같은 `documentHash`, 잘못된 암구문·기업·변조 거부, v1 형식, 디스크 CAS·백업 왕복 |
| `JSONValueTests` | `JSON.stringify` 와 같은 바이트, 중복 키·깊이 거부 |
| `MoneyTests` | 고정소수 곱셈 반올림, 금액 표시, `"123\n"`·유니코드 숫자 거부 |
| `SubmissionTests` | 제출 ZIP 구조·MANIFEST 해시, 웹과 같은 payload 직렬화 |
| `tests/test-accounts.test.mjs` | iOS Debug 테스트 계정 목록 = 웹 목록, `#if DEBUG` 전용 |

### 전체 흐름 UI 시험 (로컬 iOS 스택 필요)

```sh
npm run ios:stack                     # 다른 터미널에서 실행해 둔다
xcodebuild -project ios/Moarc.xcodeproj -scheme MoarcE2E -destination 'platform=iOS Simulator,name=iPhone 17' test
```

| 시험 | 흐름 |
| --- | --- |
| `testSupplierRecordsBuyerConfirmsAndSupplierBuildsSubmission` | 협력사 새 보관함 → 품목·거래처 → 입고 → 원본을 붙인 출고(서버 등록) → 구매기업 확인 → 협력사 제출 ZIP → 같은 암구문으로 보관함 다시 열기 |
| `testStaffEnrollsAuthenticatorBeforeWorkspace` | 추가 인증 미완료 계정의 TOTP 등록 후 업무 화면 진입 |
| `testPlatformAdministratorIsSentToWeb` | 플랫폼 관리자는 업무 화면 대신 웹 안내 |

UI 시험은 Debug 전용 실행 옵션(`-MoarcUITestReset`, `-MoarcUITestFiles`)으로 기기 보관함을 초기화하고 시험용 PDF 버튼을 띄웁니다. 이 옵션은 `#if DEBUG` 안에만 있어 Release 앱에는 없습니다.

## App Store 제출 전 확인

- 번들 ID·팀 ID 설정, 앱 아이콘(1024px, `public/brand/moarc-profile.png` 기반) 확인
- `Moarc/Support/PrivacyInfo.xcprivacy`: 추적 없음, 수집 정보(이메일·사용자 ID·기타 금융정보, 앱 기능 목적), UserDefaults 사유 `CA92.1`. App Store Connect 의 개인정보 항목을 같은 내용으로 입력
- 암호화 수출 규정: 앱은 iOS 표준 암호(CryptoKit AES-GCM, CommonCrypto PBKDF2)로 사용자 자료를 보호합니다. `ITSAppUsesNonExemptEncryption` 값은 Apple 의 [수출 규정 문서](https://developer.apple.com/documentation/security/complying-with-encryption-export-regulations)를 확인해 정한 뒤 Info.plist 에 추가
- 심사용 계정: 로그인이 필요한 앱이므로 심사 노트에 운영 환경의 시연 계정(MFA 포함 절차)을 제공해야 합니다
- 계정 생성은 웹에서만 가능하며 앱 안에서 계정을 만들지 않습니다
