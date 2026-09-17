-- =============================================================================
-- 0012. 트리거 함수 search_path 고정
-- =============================================================================
-- Supabase 보안 린터(0011_function_search_path_mutable) 대응.
-- 0004 / 0006 의 함수 정의에도 SET search_path 를 반영했으므로,
-- 새로 처음부터 적용하는 환경에서는 이 마이그레이션이 멱등한 no-op 이 된다.
-- =============================================================================

alter function app.prevent_audit_log_mutation() set search_path = public, pg_temp;
alter function app.items_guard() set search_path = public, pg_temp;
