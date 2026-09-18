-- =============================================================================
-- 0033. audit_action 값 추가 (사업자등록 진위확인)
-- =============================================================================
-- ALTER TYPE ... ADD VALUE 로 추가한 값은 같은 트랜잭션에서 사용할 수 없다.
-- 그래서 값 추가만 하고, 실제 사용은 0034 부터 한다.
-- =============================================================================

alter type public.audit_action add value if not exists 'company.registered';
alter type public.audit_action add value if not exists 'company.business_verified';
