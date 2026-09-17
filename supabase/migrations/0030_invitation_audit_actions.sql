-- =============================================================================
-- 0030. audit_action 값 추가 (직원 초대)
-- =============================================================================
-- ALTER TYPE ... ADD VALUE 는 같은 트랜잭션에서 사용할 수 없으므로 값 추가만 한다.
-- =============================================================================

alter type public.audit_action add value if not exists 'user.invited';
alter type public.audit_action add value if not exists 'user.invitation_revoked';
alter type public.audit_action add value if not exists 'user.joined';
