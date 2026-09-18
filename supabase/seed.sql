-- =============================================================================
-- 개발용 시드 데이터
-- =============================================================================
-- 목적: 화면과 권한 경계를 실제로 눌러 보기 위한 최소 시나리오.
--
-- 방식: postgres 로 실행하되 request.jwt.claims 를 세팅해 각 사용자를 흉내내고,
--       실제 RPC(bootstrap / record_outbound / confirm_delivery / request_data_access …)를
--       그대로 호출한다. 그래야 트리거·감사 로그까지 현실과 같은 상태가 된다.
--
-- 계정 (비밀번호 공통: REDACTED_TEST_PASSWORD)
--   supplier@erp.test  협력사   (주)한빛정밀    3차   암구문: hanbit-precision-2026
--   buyer@erp.test     구매기업 대성모빌리티(주) 1차
--   bank@erp.test      금융기관 한국상생은행
--
-- 브라우저에서 해야 하는 단계 (서버가 키를 갖지 않으므로 SQL 로 만들 수 없다)
--   1) bank 로 로그인 → 설정 → 키쌍 생성 (비밀키 파일 보관)
--   2) supplier 로 로그인 → 증빙 → 암구문 입력 후 세금계산서 업로드
--   3) supplier → 증빙 → 봉인 전달
--   4) bank → 수신함 → 비밀키로 봉인 해제·대조
--
-- 주의: 운영 DB 에서 실행하지 말 것. 사업자등록번호는 체크디짓만 맞춘 가상의 번호다.
--
-- 국세청 진위확인에 대하여
--   시드의 사업자등록번호는 실재하지 않으므로 국세청 조회를 통과할 수 없다.
--   그래서 여기서는 postgres 권한으로 서명 토큰을 직접 만들어 bootstrap 을 호출한다.
--   즉 시드 기업의 business_verified_at 은 "국세청이 확인해 준 값"이 아니다.
--   그 사실이 남도록 business_verification_attempts 에 시드임을 밝히는 기록을 함께 넣는다.
-- =============================================================================

do $$
declare
  v_password text := 'REDACTED_TEST_PASSWORD';
  v_user_supplier uuid := gen_random_uuid();
  v_user_buyer uuid := gen_random_uuid();
  v_user_bank uuid := gen_random_uuid();
  v_co_supplier uuid;
  v_co_buyer uuid;
  v_co_bank uuid;
  v_item_bracket uuid;
  v_item_housing uuid;
  v_item_coil uuid;
  v_partner_buyer uuid;
  v_partner_vendor uuid;
  v_partner_unlinked uuid;
  v_tx1 uuid;
  v_tx2 uuid;
  v_tx3 uuid;
  v_conf uuid;
  v_request uuid;
  v_token_expiry timestamptz := now() + interval '10 minutes';
begin
  if exists (select 1 from public.companies) then
    raise exception 'DB 에 이미 데이터가 있습니다. 시드는 빈 DB 에서만 실행하세요.';
  end if;

  -- 1) 인증 사용자 ------------------------------------------------------------
  -- 토큰 컬럼을 NULL 로 두면 GoTrue 가 문자열 변환에 실패해
  -- 로그인 시 "Database error querying schema" 가 발생한다. 반드시 빈 문자열로 넣는다.
  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data,
    confirmation_token, recovery_token, email_change_token_new, email_change,
    email_change_token_current, email_change_confirm_status,
    phone_change, phone_change_token, reauthentication_token,
    is_sso_user, is_anonymous
  )
  select
    '00000000-0000-0000-0000-000000000000',
    seed.id,
    'authenticated',
    'authenticated',
    seed.email,
    extensions.crypt(v_password, extensions.gen_salt('bf')),
    now(), now(), now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb,
    '', '', '', '',
    '', 0,
    '', '', '',
    false, false
  from (values
    (v_user_supplier, 'supplier@erp.test'),
    (v_user_buyer, 'buyer@erp.test'),
    (v_user_bank, 'bank@erp.test')
  ) as seed(id, email);

  insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  select
    u.id::text,
    u.id,
    jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true),
    'email',
    now(), now(), now()
  from auth.users u
  where u.id in (v_user_supplier, v_user_buyer, v_user_bank);

  -- 2) 기업 등록 (실제 온보딩 RPC) --------------------------------------------
  perform set_config('request.jwt.claims', json_build_object('sub', v_user_supplier::text)::text, true);
  select id into v_co_supplier from public.bootstrap_company_and_owner(
    '1234567891', '(주)한빛정밀', '김성호', 'supplier', '박지훈',
    date '2014-03-05',
    app.business_verification_token('1234567891', date '2014-03-05', '김성호', v_user_supplier, v_token_expiry),
    v_token_expiry,
    3::smallint, '자동차부품 정밀가공', '경기도 화성시 동진로 118'
  );

  perform set_config('request.jwt.claims', json_build_object('sub', v_user_buyer::text)::text, true);
  select id into v_co_buyer from public.bootstrap_company_and_owner(
    '2018123454', '대성모빌리티(주)', '이정우', 'buyer', '최유진',
    date '2005-11-21',
    app.business_verification_token('2018123454', date '2005-11-21', '이정우', v_user_buyer, v_token_expiry),
    v_token_expiry,
    1::smallint, '자동차 모듈 제조', '울산광역시 북구 염포로 700'
  );

  perform set_config('request.jwt.claims', json_build_object('sub', v_user_bank::text)::text, true);
  select id into v_co_bank from public.bootstrap_company_and_owner(
    '1048151232', '한국상생은행', '정민석', 'financial_institution', '오세영',
    date '1998-04-02',
    app.business_verification_token('1048151232', date '1998-04-02', '정민석', v_user_bank, v_token_expiry),
    v_token_expiry,
    null, '은행업', '서울특별시 중구 을지로 55'
  );

  -- 시드 기업은 국세청 조회를 거치지 않았다는 사실을 기록으로 남긴다.
  -- (record_business_verification_attempt 는 소속 기업이 없는 사용자만 호출할 수 있으므로
  --  여기서는 postgres 권한으로 직접 넣는다.)
  insert into public.business_verification_attempts (
    attempted_by, business_registration_number, outcome, detail
  )
  values
    (v_user_supplier, '1234567891', 'matched', '시드 데이터 — 국세청 조회 없이 생성됨'),
    (v_user_buyer, '2018123454', 'matched', '시드 데이터 — 국세청 조회 없이 생성됨'),
    (v_user_bank, '1048151232', 'matched', '시드 데이터 — 국세청 조회 없이 생성됨');

  -- 3) 협력사: 암호화 키 파라미터 · 품목 · 거래처 -----------------------------
  perform set_config('request.jwt.claims', json_build_object('sub', v_user_supplier::text)::text, true);

  -- salt 는 비밀이 아니므로 시드에서 고정한다. 암구문(hanbit-precision-2026)은 저장되지 않는다.
  perform public.set_encryption_salt('aGFuYml0LWRlbW8tc2FsdA==');

  insert into public.items (company_id, item_code, name, spec, unit, item_type, safety_stock)
  values
    (v_co_supplier, 'A-101', '정밀가공 브라켓', 'SUS304 · t3.0', 'EA', 'finished_goods', 200),
    (v_co_supplier, 'A-102', '모터 하우징', 'AL6061 · 가공품', 'EA', 'finished_goods', 150),
    (v_co_supplier, 'R-201', 'SUS304 코일', '폭 1200 · t3.0', 'KG', 'raw_material', 1000);

  select id into v_item_bracket from public.items where company_id = v_co_supplier and item_code = 'A-101';
  select id into v_item_housing from public.items where company_id = v_co_supplier and item_code = 'A-102';
  select id into v_item_coil from public.items where company_id = v_co_supplier and item_code = 'R-201';

  insert into public.partners (
    company_id, partner_company_id, name, business_registration_number, representative_name,
    partner_type, contact_name, contact_phone, contact_email, payment_method, payment_term_days
  )
  values (
    v_co_supplier, v_co_buyer, '대성모빌리티(주)', '2018123454', '이정우',
    'customer', '최유진', '052-200-1100', 'buyer@erp.test', 'promissory_note', 60
  )
  returning id into v_partner_buyer;

  insert into public.partners (
    company_id, name, business_registration_number, representative_name,
    partner_type, payment_method, payment_term_days
  )
  values (
    v_co_supplier, '삼정소재(주)', '3141592650', '한상우',
    'vendor', 'cash', 30
  )
  returning id into v_partner_vendor;

  -- 미가입 거래처: 사업자등록번호만 알고 있는 상태.
  -- 이 번호로 나중에 가입하면 0027 의 자동 연결이 이 레코드를 연결한다.
  insert into public.partners (
    company_id, name, business_registration_number, partner_type, payment_method, payment_term_days
  )
  values (v_co_supplier, '태산기전(주)', '7771234563', 'customer', 'promissory_note', 90)
  returning id into v_partner_unlinked;

  -- 거래관계 확인: 요청(협력사) → 응답(구매기업)
  perform public.request_partner_verification(v_partner_buyer);

  perform set_config('request.jwt.claims', json_build_object('sub', v_user_buyer::text)::text, true);
  perform public.respond_partner_verification(v_partner_buyer, 'confirm');

  -- 4) 원자재 입고 · 생산 입고 -------------------------------------------------
  perform set_config('request.jwt.claims', json_build_object('sub', v_user_supplier::text)::text, true);

  perform public.record_inbound_transaction(
    v_item_coil, v_partner_vendor, 5000, 4200, current_date - 40,
    'COIL-2608', '자재창고', 'ST-IN-2608', 'PO-HB-0801', null
  );

  -- 생산 완료 입고는 재고조정으로 기록한다 (거래 상대방이 없는 증감)
  insert into public.inventory_transactions
    (company_id, item_id, transaction_type, quantity, unit_price, transaction_date, warehouse, created_by)
  values
    (v_co_supplier, v_item_bracket, 'adjustment', 1500, 8500, current_date - 35, '완제품창고', v_user_supplier),
    (v_co_supplier, v_item_housing, 'adjustment', 800, 12400, current_date - 33, '완제품창고', v_user_supplier);

  -- 5) 납품(출고) 4건 ---------------------------------------------------------
  select id into v_tx1 from public.record_outbound_transaction(
    v_item_bracket, v_partner_buyer, 300, 8500, current_date - 28,
    'LOT-A101-0820', '완제품창고', 'ST-2026-0820', 'PO-DS-1180', '20260820-0001'
  );

  select id into v_tx2 from public.record_outbound_transaction(
    v_item_bracket, v_partner_buyer, 450, 8500, current_date - 17,
    'LOT-A101-0831', '완제품창고', 'ST-2026-0831', 'PO-DS-1204', '20260831-0002'
  );

  select id into v_tx3 from public.record_outbound_transaction(
    v_item_housing, v_partner_buyer, 200, 12400, current_date - 7,
    'LOT-A102-0910', '완제품창고', 'ST-2026-0910', 'PO-DS-1233', null
  );

  -- 미가입 거래처 납품: 확인 요청이 생성되지 않는다 (자가 입력 상태)
  perform public.record_outbound_transaction(
    v_item_bracket, v_partner_unlinked, 120, 8500, current_date - 2,
    'LOT-A101-0915', '완제품창고', 'ST-2026-0915', null, null
  );

  -- 6) 구매기업: 납품 확인 2건 (1건은 대기 상태로 남긴다) ----------------------
  perform set_config('request.jwt.claims', json_build_object('sub', v_user_buyer::text)::text, true);

  select id into v_conf from public.delivery_confirmations where inventory_transaction_id = v_tx1;
  perform public.confirm_delivery(v_conf, 'confirm');

  select id into v_conf from public.delivery_confirmations where inventory_transaction_id = v_tx2;
  perform public.confirm_delivery(v_conf, 'confirm');

  -- 7) 금융기관: 열람 요청 2건 -------------------------------------------------
  perform set_config('request.jwt.claims', json_build_object('sub', v_user_bank::text)::text, true);

  select id into v_request from public.request_data_access(
    v_co_supplier,
    array[v_tx1, v_tx2],
    '매출채권 담보대출 심사 (한도 5,000만원)'
  );

  perform public.request_data_access(
    v_co_supplier,
    array[v_tx3],
    '추가 납품 확인 후 한도 증액 심사'
  );

  -- 8) 협력사: 첫 번째 요청만 승인 (72시간) -----------------------------------
  perform set_config('request.jwt.claims', json_build_object('sub', v_user_supplier::text)::text, true);
  perform public.resolve_data_access(v_request, 'approve', 72);

  raise notice '시드 완료: 협력사 %, 구매기업 %, 금융기관 %', v_co_supplier, v_co_buyer, v_co_bank;
end;
$$;
