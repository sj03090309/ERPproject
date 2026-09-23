# 실제 서비스 출시 점검

검토일: 2026-09-23. 구체적인 실행 결과와 남은 범위는 [릴리스 기록](release-2026-09-23.md)을 따른다.

이 문서는 이 프로젝트의 실제 사용 범위에 맞춘 출시 기준이다. 대기업용 운영 체계를 무조건 요구하지
않지만, 고객사 장부와 외부 제출 자료의 신뢰에 직접 영향을 주는 경계는 생략하지 않는다.

## 자동 확인

```sh
npm ci
npm run check:secrets
npm run typecheck
npm run lint
npm test
npm run test:browser
NAPUM_BROWSER_PRODUCTION=1 npm run test:browser
npm audit --omit=dev --audit-level=high
npm run build
cd services/security-gateway
go test -race ./...
go run golang.org/x/vuln/cmd/govulncheck@v1.8.0 ./...
```

관리형 운영 환경변수는 배포 파일을 직접 출력하지 않고 다음처럼 형식만 확인한다.

```sh
npm run production:check -- /안전한/경로/production.env
```

온프레미스는 별도 계약을 사용한다.

```sh
npm run onprem:check -- deploy/on-prem/.env
```

## 출시 전 사람이 확인할 항목

- [ ] 개발·시연 데이터가 없는 별도 Supabase 운영 프로젝트를 사용한다.
- [ ] 운영 프로젝트에 모든 마이그레이션을 순서대로 적용하고 관리자 콘솔 RPC가 성공한다.
- [ ] 관리자 화면에서 DB 업데이트 경고가 없고, 조회 30회/분·사고 변경 12회/분 제한과 200개 계정 응답 상한을 검증한다. `0060` 응답 버전에서는 기존 세션 차단과 사건 이력이 활성화된다.
- [ ] `business_verification_hmac_key`와 서버의 `BUSINESS_VERIFICATION_SECRET`이 같은지 시험 기업으로 확인한다.
- [ ] `napum_gateway_login`만 사용하고 DB 소유자·`service_role` 키가 앱과 Go 환경에 없는지 확인한다.
- [ ] Go 실행 환경의 고정 egress가 정해진 뒤에만 Supabase 네트워크 제한을 켠다. 출구가 정해지기 전 임의 제한은 장애를 만든다.
- [ ] 공개 HTTPS 주소에서 가입, 이메일 확인, 비밀번호 재설정, MFA, 로그아웃 후 재로그인을 확인한다.
- [ ] 공급기업·구매기업으로 등록, 거래 등록·확인·이의·정정과 기업 직접 제출 ZIP 생성을 끝까지 시험한다.
- [ ] 관리자 화면의 국세청 상태 `설정됨`은 키 존재만 뜻한다. 실제 성공 기록과 오류 기록을 별도로 확인한다.
- [ ] 회사 폴더 또는 마운트한 NAS에서 v2 manifest와 암호화 객체가 저장되고 새 브라우저에서 복구되는지 확인한다.
- [ ] 브라우저 데이터 삭제, 폴더 권한 철회, 용량 부족, Go 중단 상황에서 원문이 서버로 우회 전송되지 않는지 확인한다.
- [ ] 신규 금융기관 계정이 차단되고 기존 계정의 업무 RPC가 `FEATURE_RETIRED`로 종료되는지 확인한다.
- [ ] 고객에게 플랫폼이 원문과 암구문을 복구해 줄 수 없다는 점, 고객 보관과 플랫폼 보안 책임이 서로 다르다는 점을 고지한다.

## 현재 판단

현재 구조는 소수 협력사를 대상으로 한 **통제된 파일럿**에 맞춰져 있다. v2는 원본을 해시 기준 개별
AES-GCM 객체로 분리하고 manifest만 revision 충돌 검사하므로 기존 64MB 단일 봉투 병목을 제거한다.
기존 v1 백업은 계속 열 수 있고, 다음 저장에서 v2로 이관된다.

다음 조건은 코드만으로 완료 처리할 수 없다.

- 운영 Supabase `ERPmain`과 비공개 Go 배포는 분리되어 있다. 릴리스마다 실제 health와 권한 검사를 반복한다.
- 실제 도메인·인증 메일·MFA를 포함한 운영 로그인 시험
- 고객사 PC/NAS에서 수행한 복구 훈련과 용량 측정
- 실제 국세청 API 성공·실패 기록 확인
- 실제 파일 누적량으로 수행한 장시간·대용량 시험

이 증거가 갖춰지기 전에는 공개 서비스 준비가 끝났다고 표현하지 않는다. 금융기관 연동은 제품 범위가 아니다.
