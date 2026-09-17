-- =============================================================================
-- 0011. 권한 하드닝 (Part 1 마무리)
-- =============================================================================
-- Supabase 는 public 스키마의 신규 객체에 anon 롤 권한을 기본 부여한다.
-- 이 플랫폼은 인증 없는 접근 경로가 전혀 없으므로, RLS 이전 단계에서
-- anon 의 테이블/함수 권한 자체를 회수한다(다층 방어).
--
-- 주의: Part 2 에서 테이블을 추가한 뒤에도 같은 회수를 반복해야 한다.
-- =============================================================================

revoke all on all tables in schema public from anon;
revoke all on all routines in schema public from anon;
revoke all on all sequences in schema public from anon;
