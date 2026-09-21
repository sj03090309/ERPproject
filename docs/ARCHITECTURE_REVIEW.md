# 실서비스 ERP 아키텍처 검토

검토일: 2026-09-21

이 문서는 제품 이름만 보고 기술을 추정하지 않는다. 공개된 공식 문서에서 확인되는 ERP 구조와 현재 구현을 비교해, 이 서비스에 필요한 결정만 기록한다.

## 확인한 실제 ERP 구조

- Odoo 19 공식 설치 문서는 Python 3.10 이상과 PostgreSQL 13 이상을 요구한다. <https://www.odoo.com/documentation/19.0/administration/on_premise/source.html>
- ERPNext의 기반인 Frappe는 Python 기반 웹 프로세스, 데이터베이스, Redis, Node 프로세스를 함께 운영하는 풀스택 구조를 공식 문서에 설명한다. <https://docs.frappe.io/framework/user/en/basics/architecture>
- SAP의 ABAP Cloud는 HANA 또는 서비스 기반 데이터 계층, ABAP/CDS 업무 계층, 서비스 노출 계층을 분리한 3계층 구조를 공식화한다. Fiori 앱은 SAPUI5와 OData로 백엔드 업무 데이터를 사용한다. <https://help.sap.com/docs/abap-cloud/abap-cloud/programming-model-aspect-architecture> <https://help.sap.com/docs/r/f42cbf488a3c4f18a570b20c57b77cfa/5_OVERVIEW/en-US/f009e97dbcc94463aabfac350b09fcf5.html>
- Microsoft의 Finance and Operations 참조 구조는 ERP를 기록의 기준으로 두고 Dataverse, Service Bus, Functions, Key Vault를 역할별로 분리한다. 재무 원장을 무분별하게 복제하지 않도록 일부 엔터티를 dual-write에서 의도적으로 제외한다. <https://learn.microsoft.com/en-us/power-platform/architecture/reference-architectures/finance-and-operations-dataverse>

공통점은 특정 언어가 아니라 **표현·업무 규칙·데이터의 분리, 거래 데이터의 단일 기준, 명시적인 외부 연동 경계**다.

## 이 프로젝트의 결론

현재의 Next.js + React + PostgreSQL/Supabase + Go 조합을 유지한다. Python이나 ABAP로 바꾸는 것은 실제 ERP가 사용하는 언어를 따라 하는 것일 뿐, 이 서비스의 신뢰 경계를 개선하지 않는다.

- Next.js는 사용자 화면과 세션 진입점을 담당한다.
- Go 보안 게이트웨이는 허용된 고정 작업만 받아 입력을 다시 검증하고, 전용 최소권한 DB 역할로 실행한다.
- PostgreSQL은 거래 최소정보, 상대방 확인, 정정 계보, 불변 감사 체인의 기준이다.
- 품목·수량·단가·연락처·계약 조건·원본 파일은 브라우저의 암호화 보관함과 사용자가 선택한 회사 폴더에 둔다.
- 외부 이메일은 명시적으로 설정한 경우에만 사용한다. 금융기관 API나 자동 자료 전송은 실행하지 않는다.
- Google Drive·OneDrive·NAS 폴더는 관계형 DB 대체물이 아니라 고객 소유 암호화 백업 대상으로 쓴다. 주 저장소와 용량·복구 단계는 [무방문 고객 소유 저장소 설계](STORAGE_ARCHITECTURE.md)에 둔다.

이 구조는 범용 ERP 전체를 흉내 내기 위한 것이 아니다. 제조 협력사의 매출채권 증빙이라는 실제 범위에서 중앙 서버가 가져야 할 정보를 줄이는 것이 핵심이다.

## 이번 검토에서 보강한 점

- 웹 상태 확인이 화면 프로세스만 보고 정상이라고 답하던 문제를 고쳤다. 이제 Go 게이트웨이와 데이터베이스 준비 상태까지 통과해야 `ok`를 반환한다.
- 인증 사용자의 `companies` 및 과거 `evidence_transfers` 직접 조회 차단을 회귀 테스트에 명시했다. 회사 암호화 재료와 과거 전달 메타데이터가 PostgREST로 다시 열리는 회귀를 막는다.
- 은행 계정·수신함·직접 제공 작업을 종료하고 신규 금융기관 가입을 DB에서 차단했다. 과거 이력은 삭제하지 않고 감사 목적으로만 보존한다.
- 데스크톱·모바일 내비게이션, 입력, 버튼, 표, 오류·로딩 화면을 하나의 디자인 규칙으로 통일했다. 신뢰 관련 문구는 구현된 사실만 표시한다.

## 완료 선언 전에 남는 운영 증거

- 실제 운영 도메인에서 TLS, CSP, MFA, 세션 갱신과 게이트웨이 장애 시 fail-closed 동작을 재검증해야 한다.
- 독립 감사 로그 내보내기, 백업 복구, 보안 사고 대응 절차는 실제 담당자가 수행한 기록이 있어야 완료다.
- 기업이 내려받는 제출 자료가 거래 사실 증빙일 뿐 금융 승인·채권 진위 보증이 아니라는 법적·상품 경계를 계약과 화면에서 함께 유지해야 한다.

따라서 이 저장소의 목표는 이 사용 사례에 맞는 실서비스 품질이다. 대기업용 전사 ERP의 모든 모듈과 운영 조직을 복제하는 것을 완료 기준으로 삼지 않는다.
