-- 0044 deliberately revokes every public routine before granting back only
-- the audited surface. When 0049/0050 were applied before 0044 during a
-- manual recovery, their grants were revoked as well. Reconcile the exact
-- platform-administrator permissions without exposing any customer tables.

revoke all on function public.platform_admin_session()
  from public, anon, service_role;
grant execute on function public.platform_admin_session() to authenticated;

revoke all on function public.platform_admin_overview()
  from public, anon, service_role;
grant execute on function public.platform_admin_overview() to authenticated;

revoke all on function public.bootstrap_platform_admin(uuid, text)
  from public, anon, authenticated;
grant execute on function public.bootstrap_platform_admin(uuid, text) to service_role;
