-- =============================================================================
-- 0038. audit_action 값 추가 (세금계산서)
-- =============================================================================
-- ALTER TYPE ... ADD VALUE 로 추가한 값은 같은 트랜잭션에서 쓸 수 없으므로 분리한다.
-- =============================================================================

alter type public.audit_action add value if not exists 'tax_invoice.registered';
alter type public.audit_action add value if not exists 'tax_invoice.matched';
alter type public.audit_action add value if not exists 'tax_invoice.cross_verified';
