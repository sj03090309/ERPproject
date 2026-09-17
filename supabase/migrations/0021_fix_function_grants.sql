-- =============================================================================
-- 0021. 함수 권한 정정 + 기본 권한(deny by default) 설정
-- =============================================================================
-- 발견한 문제
--   Supabase 는 ALTER DEFAULT PRIVILEGES 로 public 스키마의 신규 함수에
--   anon / authenticated / service_role 에게 EXECUTE 를 기본 부여한다.
--   앞선 마이그레이션의 `REVOKE ALL ... FROM PUBLIC` 은 PUBLIC 의사 롤만 대상이라
--   이 역할별 부여를 제거하지 못했다. 결과적으로
--     * lookup_company_by_business_number 가 anon 에게 열려 있었고
--       (함수 내부 가드가 막지만 의도한 노출 범위가 아니다)
--     * expire_access_requests 가 authenticated 에게 열려 있었다
--       (이미 만료된 건만 정리하므로 피해는 없지만 스케줄러 전용이어야 한다)
--
-- 조치
--   1) 두 함수의 권한을 명시적으로 정정한다
--   2) 기본 권한 자체를 회수해, 이후 추가되는 객체가 자동으로 열리지 않게 한다
--      (이 애플리케이션은 비인증 접근 경로가 전혀 없다)
-- =============================================================================

-- 1) 개별 정정 ----------------------------------------------------------------
revoke all on function public.expire_access_requests() from anon, authenticated;
grant execute on function public.expire_access_requests() to service_role;

revoke all on function public.lookup_company_by_business_number(text) from anon;
grant execute on function public.lookup_company_by_business_number(text) to authenticated;

-- 2) 기존 객체 재점검 --------------------------------------------------------
revoke all on all tables in schema public from anon;
revoke all on all routines in schema public from anon;
revoke all on all sequences in schema public from anon;

-- 3) 기본 권한 회수 (deny by default) ----------------------------------------
-- 주의: 앞으로 public 스키마에 만드는 객체는 anon 권한을 자동으로 받지 않는다.
-- 익명 접근이 필요한 객체가 생기면 그때 명시적으로 GRANT 해야 한다.
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke all on sequences from anon;
alter default privileges in schema public revoke execute on functions from anon;
