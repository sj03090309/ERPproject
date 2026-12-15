# 보안 정책

## 취약점 신고

보안 문제를 발견하면 공개 이슈로 올리지 말고, 이 저장소의 **Security → Report a vulnerability**(비공개 취약점 신고)로 알려 주세요.

- 재현 방법, 영향 범위, 가능하면 제안하는 수정 방향을 적어 주시면 빠르게 확인할 수 있습니다.
- 실제 고객 데이터·운영 서버에 대한 테스트는 하지 말아 주세요. 체험 모드(`npm run demo`)나 로컬 환경으로 재현해 주세요.

## 지원 범위

`main` 브랜치의 최신 코드만 관리합니다.

## 이 저장소가 지키는 원칙

- 비밀값(DB 비밀번호, `service_role`·`sb_secret_` 키, 서명키)은 저장소에 두지 않습니다. `npm run check:secrets` 와 GitHub Secret scanning·Push protection 이 막습니다.
- 브라우저는 publishable 키와 사용자 세션만 씁니다. 업무 DB 접근은 Go 게이트웨이를 거치며 DB 가 권한을 최종 확인합니다.
- 원본 파일·단가는 사용자 기기에서 암호화해 보관합니다.
