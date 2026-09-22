-- A deliberately tiny, read-only database request for the Free-plan activity
-- monitor. It cannot read company, user, finance, or audit data.
begin;

create function public.platform_heartbeat() returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('status','ok')
$$;

revoke all on function public.platform_heartbeat()
  from public,anon,authenticated,service_role;
grant execute on function public.platform_heartbeat() to anon,authenticated;

comment on function public.platform_heartbeat() is
  'Read-only Free-plan activity heartbeat. Returns no tenant, user, financial, or audit data.';

commit;
