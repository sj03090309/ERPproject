-- Optional business-notification email is off unless an operator deliberately
-- enables it. Auth verification/password recovery mail is a separate service.
create or replace function app.notification_config() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare raw text; config jsonb;
begin
  select s.decrypted_secret into raw from vault.decrypted_secrets s
    where s.name='notification_config' limit 1;
  if raw is null then return null; end if;
  begin config:=raw::jsonb; exception when others then return null; end;
  if config->'enabled' is distinct from 'true'::jsonb
    or coalesce(config->>'api_key','')='' or coalesce(config->>'from','')='' then
    return null;
  end if;
  return config;
end $$;
revoke all on function app.notification_config() from public,anon,authenticated,service_role;
