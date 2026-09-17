-- =============================================================================
-- 0022. audit_action 값 추가 (키 등록 · 봉인 전달)
-- =============================================================================
-- ALTER TYPE ... ADD VALUE 는 같은 트랜잭션 안에서 그 값을 '사용'할 수 없다.
-- 그래서 값 추가만 하는 마이그레이션을 따로 두고, 실제 사용은 다음 파일부터 한다.
-- =============================================================================

alter type public.audit_action add value if not exists 'key.registered';
alter type public.audit_action add value if not exists 'transfer.created';
alter type public.audit_action add value if not exists 'transfer.verified';
alter type public.audit_action add value if not exists 'transfer.verification_failed';
