-- Only the private Go process may execute business operations. Auth/profile and
-- onboarding retain their separately audited, minimal authenticated endpoints.
begin;
do $$ begin
  if not exists (select 1 from pg_roles where rolname='napum_gateway') then
    create role napum_gateway nologin nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
  end if;
end $$;
revoke all on function public.secure_workspace(text,jsonb) from public,anon,authenticated,service_role;
grant usage on schema public to napum_gateway;
grant execute on function public.secure_workspace(text,jsonb) to napum_gateway;
-- No table permissions, membership in authenticated, or signing/service_role key.
-- Provision a separate LOGIN with only membership in napum_gateway, out of band.
commit;
