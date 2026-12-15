# 고객사 내부 배포

이 구성은 기본 제품의 필수 설치물이 아닌 선택형 운영 자료다. 계약·망분리·규제 요건이 있는 고객이 자체 호스팅 Supabase와 함께 Next.js ERP 및 Go 보안 게이트웨이를 내부에서 실행할 때 사용한다. 우리 또는 전산 담당자가 서버 한 곳에 한 번 배치하고, 직원들은 다운로드나 설치 없이 사내 브라우저로 접속한다.

## 준비

- Docker Engine과 Docker Compose
- 메모리 8GB 이상과 SSD를 권장하는 사내 서버·NAS·업무용 PC
- 고객사 내부에 설치한 운영용 Supabase Docker 구성
- ERP용 내부 DNS·HTTPS 주소와 Supabase API용 내부 DNS·HTTPS 주소
- PostgreSQL 서버 인증서를 확인할 CA와 `napum_gateway_login` 전용 계정

Supabase CLI의 로컬 개발 스택은 운영용으로 사용하지 않는다. 자체 호스팅 Supabase의 설치와 업데이트는 [공식 Docker 문서](https://supabase.com/docs/guides/self-hosting/docker)를 따르고, 앱 DB에는 이 저장소의 마이그레이션을 `0048`까지 적용한다.

## 실행

```sh
cp deploy/on-prem/.env.example deploy/on-prem/.env
chmod 600 deploy/on-prem/.env
```

환경파일의 예시 주소와 비밀값을 모두 실제 값으로 바꾼 뒤 검사한다.

```sh
npm run onprem:check -- deploy/on-prem/.env
docker compose --env-file deploy/on-prem/.env -f deploy/on-prem/compose.yaml build
docker compose --env-file deploy/on-prem/.env -f deploy/on-prem/compose.yaml up -d
docker compose --env-file deploy/on-prem/.env -f deploy/on-prem/compose.yaml ps
```

앱은 기본적으로 서버의 `127.0.0.1:3000`에만 열린다. 고객사가 관리하는 Caddy, Nginx 또는 기존 L7 장비가 `SITE_URL`의 HTTPS를 종료하고 이 주소로 전달해야 한다. `X-Forwarded-Proto`, `Host`를 정확히 전달하고, `X-Forwarded-For`는 **클라이언트가 보낸 값을 이어 붙이지 말고 프록시가 본 접속자 IP로 덮어쓴다**(Nginx: `proxy_set_header X-Forwarded-For $remote_addr;`, Caddy 는 기본 동작). 앱은 이 헤더의 첫 값을 감사 로그 IP로 쓰므로, 이어 붙이면 접속자가 IP를 위조할 수 있다. 요청 본문·Authorization 헤더를 접근 로그에 기록하지 않는다.

## 데이터와 포트

- 앱 컨테이너: 호스트 loopback 3000에만 연결
- Go 게이트웨이: Docker 내부망 8081만 사용, 호스트에 공개하지 않음
- PostgreSQL: 고객사 내부 TLS 연결, `sslmode=verify-full`
- 원본 파일·단가·품목 상세: 브라우저 암호화 보관함과 회사 폴더
- 최소 거래정보·동의·감사 기록: 고객사 내부 PostgreSQL

`GATEWAY_SHARED_KEY`, DB 비밀번호, 기업 진위확인 서명키는 브라우저 환경변수에 넣지 않는다. 환경파일을 운영 백업에 평문으로 복제하지 말고 고객사의 비밀 관리 절차에 포함한다.

## 업데이트와 복구

업데이트 전 DB 백업과 암호화 보관함 복구 가능 여부를 확인한다. 새 이미지는 별도 장비에서 빌드·검사한 뒤 승인된 방식으로 반입할 수 있다. 장애 시 권한 검사를 우회하거나 브라우저에서 DB 업무 함수를 직접 호출하도록 되돌리지 않는다. Go 게이트웨이가 중단되면 서버 등록은 실패하지만 기기의 원본과 전송 대기 자료는 유지된다.
