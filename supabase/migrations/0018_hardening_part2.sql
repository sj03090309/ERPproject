-- =============================================================================
-- 0018. 권한 하드닝 (Part 2 마무리)
-- =============================================================================
-- Part 2 에서 추가된 테이블·함수에 대해서도 anon 롤 권한을 회수한다.
-- (0011 과 동일한 이유. Supabase 는 신규 객체에 anon 권한을 기본 부여한다.)
-- =============================================================================

revoke all on all tables in schema public from anon;
revoke all on all routines in schema public from anon;
revoke all on all sequences in schema public from anon;
