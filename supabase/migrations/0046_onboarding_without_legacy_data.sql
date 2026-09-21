-- New companies no longer modify the quarantined legacy ERP.
create or replace function public.bootstrap_company_and_owner(
  p_business_registration_number text,
  p_name text,
  p_representative_name text,
  p_company_type public.company_type,
  p_user_name text,
  p_business_start_date date,
  p_verification_token text,
  p_verification_expires_at timestamptz,
  p_tier smallint default null,
  p_industry text default null,
  p_address text default null
)
returns public.companies
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_company public.companies;
  v_email text;
  v_brn text := regexp_replace(coalesce(p_business_registration_number, ''), '[^0-9]', '', 'g');
begin
  if coalesce(auth.jwt()->>'aal','') <> 'aal2' then
    raise exception 'mfa_required' using errcode='42501';
  end if;

  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  if exists (select 1 from public.users u where u.id = auth.uid()) then
    raise exception 'user_already_provisioned: 이미 소속 기업이 있는 사용자입니다'
      using errcode = '23505';
  end if;

  if v_brn !~ '^[0-9]{10}$' then
    raise exception 'invalid_business_registration_number' using errcode = '22023';
  end if;

  if p_business_start_date is null
     or p_business_start_date < date '1948-01-01'
     or p_business_start_date > current_date then
    raise exception 'invalid_business_start_date: 개업일자가 올바르지 않습니다'
      using errcode = '22023';
  end if;

  -- 토큰이 아예 없는 경우와 만료된 경우는 사용자가 해야 할 일이 다르므로 구분한다.
  if p_verification_token is null or p_verification_expires_at is null then
    raise exception 'business_verification_required: 국세청 사업자등록 진위확인을 통과해야 등록할 수 있습니다'
      using errcode = '42501';
  end if;

  if p_verification_expires_at <= now() then
    raise exception 'business_verification_expired: 진위확인 결과가 만료되었습니다. 다시 시도해 주세요'
      using errcode = '42501';
  end if;

  if p_verification_expires_at > now() + interval '1 hour' then
    raise exception 'business_verification_required: 진위확인 결과가 올바르지 않습니다'
      using errcode = '42501';
  end if;

  if not app.business_verification_token_matches(
       v_brn, p_business_start_date, p_representative_name,
       auth.uid(), p_verification_expires_at, p_verification_token
     ) then
    raise exception 'business_verification_required: 국세청 사업자등록 진위확인을 통과해야 등록할 수 있습니다'
      using errcode = '42501';
  end if;

  if exists (select 1 from public.companies c where c.business_registration_number = v_brn) then
    raise exception 'company_already_registered: 이미 등록된 사업자등록번호입니다'
      using errcode = '23505';
  end if;

  select au.email into v_email from auth.users au where au.id = auth.uid();

  insert into public.companies (
    business_registration_number, name, representative_name, company_type, tier,
    industry, address, business_start_date, business_verified_at
  )
  values (
    v_brn, btrim(p_name), btrim(p_representative_name), p_company_type,
    case when p_company_type = 'financial_institution' then null else p_tier end,
    p_industry, p_address, p_business_start_date, now()
  )
  returning * into v_company;

  insert into public.users (id, company_id, name, email, role)
  values (auth.uid(), v_company.id, btrim(p_user_name), v_email, 'admin');

  perform app.write_audit_log(
    'company.business_verified', 'companies', v_company.id::text, v_company.id,
    jsonb_build_object(
      'source', 'nts_validate',
      'business_start_date', to_char(p_business_start_date, 'YYYY-MM-DD')
    )
  );

  perform app.write_audit_log(
    'company.registered', 'companies', v_company.id::text, v_company.id,
    jsonb_build_object('company_type', p_company_type::text, 'tier', v_company.tier)
  );

  return v_company;
end;
$$;

-- Enforce MFA and verified email at the DB boundary, including onboarding
-- accounts that do not yet have a public.users row.
create or replace function public.get_my_invitations()
returns table(invitation_id uuid,company_id uuid,company_name text,
  company_type public.company_type,role public.user_role,invited_at timestamptz,expires_at timestamptz)
language plpgsql volatile security definer set search_path='' as $$
declare v_email text;
begin
  if auth.uid() is null or coalesce(auth.jwt()->>'aal','')<>'aal2' then
    raise exception 'mfa_required' using errcode='42501';
  end if;
  select lower(u.email) into v_email from auth.users u
    where u.id=auth.uid() and u.email_confirmed_at is not null;
  if v_email is null then raise exception 'verified_email_required' using errcode='42501'; end if;
  perform app.security_log('account.invitations_read');
  return query select i.id,c.id,c.name,c.company_type,i.role,i.created_at,i.expires_at
    from public.user_invitations i join public.companies c on c.id=i.company_id
    where lower(i.email)=v_email and i.accepted_at is null and i.revoked_at is null
      and i.expires_at>clock_timestamp()
      and exists(select 1 from public.users inviter where inviter.id=i.invited_by
        and inviter.company_id=i.company_id and inviter.is_active and inviter.role='admin')
    order by i.created_at desc;
end $$;

create or replace function public.accept_invitation(
  p_invitation_id uuid,p_user_name text,p_ip_address inet default null,p_user_agent text default null
) returns public.users
language plpgsql security definer set search_path='' as $$
declare invitation public.user_invitations; v_email text; result public.users;
begin
  if auth.uid() is null or coalesce(auth.jwt()->>'aal','')<>'aal2' then
    raise exception 'mfa_required' using errcode='42501';
  end if;
  if exists(select 1 from public.users where id=auth.uid()) then
    raise exception 'user_already_provisioned' using errcode='23505';
  end if;
  if length(btrim(coalesce(p_user_name,''))) not between 1 and 256 then
    raise exception 'invalid_user_name' using errcode='22023';
  end if;
  select lower(u.email) into v_email from auth.users u
    where u.id=auth.uid() and u.email_confirmed_at is not null;
  if v_email is null then raise exception 'verified_email_required' using errcode='42501'; end if;
  select * into invitation from public.user_invitations where id=p_invitation_id for update;
  if invitation.id is null or lower(invitation.email) is distinct from v_email then
    raise exception 'invitation_not_found' using errcode='42501';
  end if;
  if invitation.accepted_at is not null or invitation.revoked_at is not null
    or invitation.expires_at<=clock_timestamp() then
    raise exception 'invitation_already_resolved' using errcode='23514';
  end if;
  if not exists(select 1 from public.users where id=invitation.invited_by
    and company_id=invitation.company_id and is_active and role='admin') then
    raise exception 'invitation_not_found' using errcode='42501';
  end if;
  insert into public.users(id,company_id,name,email,role)
    values(auth.uid(),invitation.company_id,btrim(p_user_name),v_email,invitation.role)
    returning * into result;
  update public.user_invitations set accepted_at=clock_timestamp(),accepted_by=result.id
    where id=invitation.id;
  perform app.write_audit_log('user.joined','users',result.id::text,result.company_id,
    jsonb_build_object('invitation_id',invitation.id,'role',invitation.role),p_ip_address,p_user_agent);
  return result;
end $$;
