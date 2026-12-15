# Go 검증 서비스 실행과 전환

기본 무설치 웹 운영에서는 플랫폼 서버에서 실행하고, 내부망 요건이 있는 고객만 선택형 온프레미스로 배치하는 서버 구성 요소다. 직원 PC에 개별 설치하는 프로그램은 아니다. 원본 파일, 열 이름, 품목, 단가, 암구문은 이 서비스에 보내지 않는다. Vercel에서는 비공개 서비스로 배치하며 운영 검증 범위는 [최신 릴리스 기록](../release-2026-09-23.md)을 따른다. 예외적으로 기존 서버 자료를 제거하기 위한 관리자 전용 `legacy_export`는 남아 있는 과거 상세자료를 DB에서 기기로 반환한다. 이 경로는 기존 이관 절차의 한시적 읽기 경로이며 새 상세자료를 저장하지 않는다.

## 연결과 권한

브라우저 → 같은 출처의 Next.js `/api/workspace` → Go `/v1/workspace` → PostgreSQL 순서다. 브라우저의 외부 허용 도메인은 늘리지 않는다. Next.js는 설정된 사이트 Origin, 본문 16KB, 허용 항목을 검사한다. Go는 서버 간 비밀값, 같은 본문 한도와 중복 JSON 키, 허용 업무·형식을 검사한다. 사용자 토큰은 설정된 Supabase Auth `/auth/v1/user`에 보내 검증한 다음 사용자 ID·발급자·대상·만료·MFA를 확인한다. 회사 ID와 관리자 여부를 파일 또는 토큰의 사용자 편집 메타데이터에서 받아들이지 않는다.

Go는 토큰 서명 키나 service_role 키를 갖지 않는다. 검증된 사용자 ID·AAL·session_id만 트랜잭션의 `request.jwt.claims`에 설정하고 `SET LOCAL ROLE napum_gateway`로 제한된 업무 함수 한 개를 실행한다. DB가 현재 소속·활성 여부·세션 차단·권한·중복·정정을 최종 검사한다. 풀의 사용자 문맥은 트랜잭션 종료 시 사라진다. `0048`이 일반 사용자와 service_role의 직접 업무 RPC 실행을 막고, `0054`가 은행 작업과 금융기관 계정을 종료한다. 프로필·가입·초대는 기존 별도 통제를 유지한다.

PostgreSQL 16+ 역할 멤버십은 `INHERIT`와 `SET`이 별개다. 부트스트랩은 `grant napum_gateway to napum_gateway_login with inherit true, set true`를 적용한다. 원시 테이블 권한은 주지 않는다. 시작 시 SET 권한을 검증하며 `/healthz`도 연결뿐 아니라 실제 역할 전환과 함수 실행권을 검사한다.

## 설정

1. 검증 DB에 `0061_bounded_workspace_snapshot.sql`까지 순서대로 적용한다. 기존 앱을 함께 바꾸지 않으면 업무 요청이 실패한다. 이미 운영 중인 `0058` 환경에서 이번 버전으로 전환할 때는 릴리스 기록의 호환 배포 순서를 따른다.
2. DB 운영자 권한으로 로그인 역할을 별도 생성한다. 운영 DB 소유자 URL은 Go 시작 시 거절한다. 다음 예제에는 비밀번호를 넣지 않았다.

```sql
create role napum_gateway_login login noinherit nosuperuser nocreatedb nocreaterole nobypassrls;
grant napum_gateway to napum_gateway_login with inherit true, set true;
```

비밀번호는 승인된 비밀 관리 경로 또는 psql의 `\password napum_gateway_login`으로 설정한다. 다른 역할·테이블·스키마 생성 권한을 추가하지 않는다. `authenticated`나 소유자 역할을 이 계정에 부여하지 않는다. DB와 API 계정 권한 변경은 운영 배포 절차에서 검토한다.

3. Next.js에 `SECURITY_GATEWAY_URL`, `GATEWAY_SHARED_KEY`를 설정한다. Go에는 `services/security-gateway/.env.example`의 변수를 서버 환경으로 주입한다. 두 서비스의 공유 값은 32자 이상 난수이며 브라우저 공개 환경변수로 만들지 않는다. Go의 DB 비밀번호는 Next.js에 넣지 않는다.
4. Go 1.27.5 이상에서 `services/security-gateway` 디렉터리의 `go build -o security-gateway .`로 빌드하고 실행한다. `.env` 파일은 자동으로 읽지 않는다. 제공한 Dockerfile은 같은 프로그램을 빌드하며 온프레미스 Compose에서 사용한다.
5. 같은 서버의 로컬 개발은 `127.0.0.1:8081`로 연결한다. 별도 호스트는 검증된 HTTPS 내부 엔드포인트와 TLS 종료 프록시를 사용한다. Go HTTP 포트를 공개 인터넷에 직접 노출하지 않는다. 온프레미스 Compose는 `SECURITY_GATEWAY_PRIVATE_HTTP_HOST=security-gateway`로 정확히 지정한 컨테이너 호스트만 내부 HTTP로 허용하고 포트를 호스트에 공개하지 않는다.
6. DB 연결은 `sslmode=verify-full` 및 신뢰할 수 있는 CA로 인증서를 확인한다. loopback 개발 외에는 미검증 TLS·평문·평문 fallback 설정을 거부한다. DB 방화벽에서 Go 실행 환경만 허용하고 비밀 회전·인증서 만료 감시를 구성한다.

로컬 개발에서는 Supabase Connect 화면에서 **Session pooler**의 호스트를 확인한 뒤 저장소 루트에서 `npm run gateway:configure -- aws-0-REGION.pooler.supabase.com`을 한 번 실행한다. 직접 연결 주소는 IPv6 전용일 수 있으므로 IPv4 네트워크에서 임의로 사용하지 않는다. 이 명령은 비밀값을 출력하지 않고 `.env.local`, `services/security-gateway/.env.local`, 그리고 운영자가 Supabase SQL 편집기에서 적용할 `services/security-gateway/.env.local.sql`을 만든다. 연결에는 Supabase 대시보드가 제공하는 루트 인증서와 `sslmode=verify-full`을 함께 사용한다. 저장소의 `services/security-gateway/certs/supabase-prod-ca-2021.crt` 지문은 배포 전에 공식 대시보드의 인증서와 대조한다. SQL 적용 후 `npm run gateway:start`는 Go 바이너리를 필요할 때만 다시 빌드해 실행한다. Next.js까지 함께 실행할 때는 `npm run dev:full`을 사용한다. 생성 파일은 모두 `.env*` 규칙으로 Git에서 제외되며 DB 비밀번호는 Next.js 환경에 넣지 않는다. 시스템 Go가 PATH에 없으면 `GO_BINARY=/절대/경로/go`로 지정할 수 있다.

`GATEWAY_DB_MAX_CONNS` 기본값은 4이며 1~16 범위다. 요청은 12초, DB 문장은 8초, 잠금 대기는 3초로 제한한다. 업무별 DB 요청 제한은 사용자당 120회/분이다. 파일 등록 화면은 40건씩 순차 전송하며 각 요청 뒤 1초 간격을 둔다. 운영 프록시에도 연결/요청 제한과 중단 감시를 적용한다. 프로세스 로그와 HTTP 프록시 로그에 Authorization, 서버 간 비밀값, 본문을 수집하지 않는다.

## 검증과 장애 시 동작

```sh
go test -race ./...
go test -run=^$ -fuzz=FuzzJSONBoundary -fuzztime=10s
go run golang.org/x/vuln/cmd/govulncheck@v1.8.0 ./...
```

저장소 루트에서 `npm test`, `npm run test:browser`도 실행한다. 브라우저 시험은 실제 Go 프로세스와 PostgreSQL 엔진을 연결한다. PGlite의 단일 연결 제약 때문에 시험의 풀은 1개이고, 인증·프로필 응답은 시험용 어댑터다. 운영 PostgreSQL 연결 풀의 동시성, 실제 Supabase MFA·키 회전·인증서·네트워크 제한은 별도 검증 프로젝트에서 확인해야 한다. Docker 이미지의 실제 빌드/기동은 Docker가 있는 배포 환경에서 확인한다.

Go가 꺼지거나 연결 설정이 없으면 업무 요청은 실패하며 직접 RPC로 돌아가지 않는다. 기기에 저장된 원본과 대기 자료는 유지된다. 재시도는 같은 ID·내용을 전송한다. DB 함수 실행권을 일반 사용자에게 되돌려 장애를 우회하지 않는다. 가입·로그인·프로필 접근이 가능하더라도 업무 등록 성공을 뜻하지 않는다.

배포는 점검 시간에 DB 역할/권한 → Go 서비스 → Next.js 설정·앱을 맞추고, 공급기업·구매기업의 등록·확인·정정·제출 ZIP 생성과 금융기관 계정/과거 은행 작업 차단을 재검증한다. 기존 상세자료 삭제는 [이관 절차](MIGRATION.md)의 별도 복구 검증 후 진행한다.
