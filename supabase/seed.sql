-- Development-only seed for the current company-to-company workflow.
-- Password: not stored here. Run `set app.test_password = '<password>';` in the same session before this file.
--   supplier@erp.test  (주)한빛정밀
--   buyer@erp.test     대성모빌리티(주)
-- No financial-institution account, inbox, grant or bank API is created.

do $$
declare
  v_password text := nullif(current_setting('app.test_password', true), '');
  v_user_supplier uuid := gen_random_uuid();
  v_user_buyer uuid := gen_random_uuid();
  v_session_supplier uuid := gen_random_uuid();
  v_session_buyer uuid := gen_random_uuid();
  v_co_supplier uuid;
  v_co_buyer uuid;
  v_tx1 uuid := gen_random_uuid();
  v_tx2 uuid := gen_random_uuid();
  v_tx3 uuid := gen_random_uuid();
  v_token_expiry timestamptz := now() + interval '10 minutes';
  v_today date := current_date;
begin
  if v_password is null then
    raise exception '테스트 비밀번호가 없습니다. 먼저 set app.test_password = ''<비밀번호>''; 를 같은 세션에서 실행하세요.';
  end if;
  if exists (select 1 from public.companies) then
    raise exception 'DB 에 이미 데이터가 있습니다. 시드는 빈 DB 에서만 실행하세요.';
  end if;

  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data,
    confirmation_token, recovery_token, email_change_token_new, email_change,
    email_change_token_current, email_change_confirm_status,
    phone_change, phone_change_token, reauthentication_token,
    is_sso_user, is_anonymous
  )
  select
    '00000000-0000-0000-0000-000000000000', seed.id,
    'authenticated', 'authenticated', seed.email,
    extensions.crypt(v_password, extensions.gen_salt('bf')),
    now(), now(), now(),
    '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb,
    '', '', '', '', '', 0, '', '', '', false, false
  from (values
    (v_user_supplier, 'supplier@erp.test'),
    (v_user_buyer, 'buyer@erp.test')
  ) as seed(id, email);

  insert into auth.identities (
    provider_id, user_id, identity_data, provider,
    last_sign_in_at, created_at, updated_at
  )
  select
    u.id::text, u.id,
    jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true),
    'email', now(), now(), now()
  from auth.users u
  where u.id in (v_user_supplier, v_user_buyer);

  -- Synthetic sessions exist only while constructing local demo records.
  insert into auth.sessions(id,user_id)
    values (v_session_supplier,v_user_supplier),(v_session_buyer,v_user_buyer);

  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', v_user_supplier::text, 'aal', 'aal2', 'session_id', v_session_supplier::text)::text,
    true
  );
  perform public.security_session_touch();
  select id into v_co_supplier from public.bootstrap_company_and_owner(
    '1234567891', '(주)한빛정밀', '김성호', 'supplier', '박지훈',
    date '2014-03-05',
    app.business_verification_token(
      '1234567891', date '2014-03-05', '김성호', v_user_supplier, v_token_expiry
    ),
    v_token_expiry,
    3::smallint, '자동차부품 정밀가공', '경기도 화성시 동진로 118'
  );

  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', v_user_buyer::text, 'aal', 'aal2', 'session_id', v_session_buyer::text)::text,
    true
  );
  perform public.security_session_touch();
  select id into v_co_buyer from public.bootstrap_company_and_owner(
    '2018123454', '대성모빌리티(주)', '이정우', 'buyer', '최유진',
    date '2005-11-21',
    app.business_verification_token(
      '2018123454', date '2005-11-21', '이정우', v_user_buyer, v_token_expiry
    ),
    v_token_expiry,
    1::smallint, '자동차 모듈 제조', '울산광역시 북구 염포로 700'
  );

  insert into public.business_verification_attempts (
    attempted_by, business_registration_number, outcome, detail
  ) values
    (v_user_supplier, '1234567891', 'matched', '시드 데이터 — 국세청 조회 없이 생성됨'),
    (v_user_buyer, '2018123454', 'matched', '시드 데이터 — 국세청 조회 없이 생성됨');

  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', v_user_supplier::text, 'aal', 'aal2', 'session_id', v_session_supplier::text)::text,
    true
  );
  perform public.secure_workspace('record', jsonb_build_object(
    'id', v_tx1,
    'buyerNumber', '2018123454',
    'amount', '2550000.0000',
    'deliveredOn', (v_today - 28)::text,
    'dueOn', (v_today + 32)::text,
    'previousId', null,
    'reasonCode', 'initial',
    'documentHash', repeat('a', 64),
    'evidenceHashes', jsonb_build_array(repeat('b', 64))
  ));
  perform public.secure_workspace('record', jsonb_build_object(
    'id', v_tx2,
    'buyerNumber', '2018123454',
    'amount', '3825000.0000',
    'deliveredOn', (v_today - 17)::text,
    'dueOn', (v_today + 43)::text,
    'previousId', null,
    'reasonCode', 'initial',
    'documentHash', repeat('c', 64),
    'evidenceHashes', jsonb_build_array(repeat('d', 64))
  ));
  perform public.secure_workspace('record', jsonb_build_object(
    'id', v_tx3,
    'buyerNumber', '2018123454',
    'amount', '2480000.0000',
    'deliveredOn', (v_today - 7)::text,
    'dueOn', (v_today + 53)::text,
    'previousId', null,
    'reasonCode', 'initial',
    'documentHash', repeat('e', 64),
    'evidenceHashes', jsonb_build_array(repeat('f', 64))
  ));

  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', v_user_buyer::text, 'aal', 'aal2', 'session_id', v_session_buyer::text)::text,
    true
  );
  perform public.secure_workspace('decide', jsonb_build_object(
    'eventId', v_tx1, 'decision', 'confirmed', 'reasonCode', 'accepted'
  ));
  perform public.secure_workspace('decide', jsonb_build_object(
    'eventId', v_tx2, 'decision', 'confirmed', 'reasonCode', 'accepted'
  ));

  raise notice '시드 완료: 협력사 %, 구매기업 %', v_co_supplier, v_co_buyer;
end;
$$;
