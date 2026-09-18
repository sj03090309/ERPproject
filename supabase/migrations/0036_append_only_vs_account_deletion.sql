-- =============================================================================
-- 0036. Append-only 테이블과 계정 삭제의 충돌 해소
-- =============================================================================
-- 발견한 문제
--   auth.users 행을 지울 수 없었다. 계정 삭제 요청(개인정보 파기)이나 Supabase
--   대시보드의 사용자 삭제가 모두 다음 메시지로 실패한다.
--     audit_logs_is_append_only: UPDATE 연산은 허용되지 않습니다
--
-- 원인
--   append-only 보호는 문장(statement) 단위 트리거로 걸려 있다. 문장 단위 트리거는
--   대상 행이 0건이어도 문장마다 한 번씩 발동한다. 그런데 FK 의 참조 동작
--   (ON DELETE SET NULL / CASCADE)도 결국 그 테이블에 대한 UPDATE/DELETE 문장이므로,
--   사용자를 지우려는 순간 참조 동작이 트리거에 막힌다.
--   0034 에서 추가한 business_verification_attempts 의 CASCADE 도 같은 벽을 하나 더 세웠다.
--
-- 해결
--   두 테이블에서 '사용자'를 가리키는 FK 만 제거하고 uuid 컬럼은 그대로 둔다.
--
--   이것이 오히려 감사 기록의 본래 성질에 맞다. 감사 로그는 "그 시점에 누가 했는지"를
--   적어 두는 역사 기록이다. 나중에 계정이 지워졌다고 해서 그 사실이 달라지지 않는다.
--   ON DELETE SET NULL 은 계정 삭제를 빌미로 행위자 정보를 지우는 동작이므로,
--   append-only 취지에 오히려 어긋난다.
--
--   개인정보는 users / auth.users 에 있고 그쪽은 정상적으로 삭제된다. 남는 uuid 는
--   그 자체로는 누구인지 알 수 없는 값이므로, 결과적으로 가명화된 기록이 된다.
--
-- 기업(companies)에 대한 FK 는 그대로 둔다. 기업은 거래 증빙의 기준 주체라
-- 삭제하지 않는 것이 설계이며(DELETE 정책 자체가 없다), FK 가 그 의도를 지켜 준다.
-- =============================================================================

alter table public.audit_logs
  drop constraint audit_logs_actor_id_fkey;

comment on column public.audit_logs.actor_id is
  '행위 시점의 사용자 id. 계정이 삭제되어도 기록은 남는다(FK 없음: 역사 기록이므로).';

alter table public.business_verification_attempts
  drop constraint business_verification_attempts_attempted_by_fkey;

comment on column public.business_verification_attempts.attempted_by is
  '시도한 계정 id. 계정이 삭제되어도 기록은 남는다(FK 없음: 사칭 시도 추적이 목적).';
