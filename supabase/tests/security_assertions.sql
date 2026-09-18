-- =============================================================================
-- 보안 경계 회귀 테스트
-- =============================================================================
-- 실행 방법
--   Supabase SQL Editor 또는 psql 에서 이 파일 전체를 실행한다.
--   BEGIN … ROLLBACK 으로 감싸져 있어 데이터가 남지 않는다.
--   성공하면 마지막에 'ALL ASSERTIONS PASSED' NOTICE 가 출력된다.
--   실패하면 어떤 단정이 깨졌는지 예외 메시지로 알려주고 전체가 롤백된다.
--
-- 권한: auth.users 에 픽스처를 만들기 위해 postgres(소유자) 권한이 필요하다.
--
-- 픽스처의 사업자등록번호는 체크디짓이 맞는 가상의 번호이며, seed.sql 의 데모 데이터와
-- 겹치지 않는 값을 쓴다(companies.business_registration_number 가 전역 UNIQUE 이므로).
--
-- 검증 방식
--   request.jwt.claims 를 세팅해 각 사용자를 흉내내고 role 을 authenticated 로 바꾼다.
--   그래야 RLS·트리거가 실제 요청과 같은 조건에서 동작한다.
--   (postgres 는 테이블 소유자라 RLS 를 우회하므로 role 전환이 반드시 필요하다)
--
-- 주의: 이 테스트는 "막혀야 하는 것이 막히는가"를 본다. RLS 는 위반을 예외로 알리지 않고
--       행을 조용히 걸러내는 경우가 많으므로, 그때는 '값이 변하지 않았는가'로 확인한다.
-- =============================================================================

begin;

do $$
declare
  -- 픽스처
  u_sup uuid := gen_random_uuid();   -- 협력사 담당자 (admin)
  u_buy uuid := gen_random_uuid();   -- 구매기업 담당자 (admin)
  u_fin uuid := gen_random_uuid();   -- 금융기관 심사역 (admin)
  u_out uuid := gen_random_uuid();   -- 나중에 미가입 거래처로 가입할 사용자
  u_nobody uuid := gen_random_uuid(); -- 끝까지 소속이 없는 무관한 제3자
  co_sup uuid; co_buy uuid; co_fin uuid;
  item_a uuid; item_b uuid;
  p_customer uuid; p_vendor uuid; p_unlinked uuid;
  tx_in uuid; tx_out1 uuid; tx_out2 uuid; tx_unlinked uuid;
  conf1 uuid;
  hash1 uuid; hash_oos uuid;
  req_ok uuid; req_pending uuid;
  transfer1 uuid; transfer2 uuid;
  inv1 uuid;
  jwk jsonb := jsonb_build_object(
    'kty','RSA','e','AQAB','alg','RSA-OAEP-256',
    'n','sQ7bF9Lm2xN8pQ4rT6vY1wZ3aB5cD7eF9gH0iJ2kL4mN6oP8qR0sT2uV4wX6yZ8a');
  plain bytea := 'evidence-plaintext'::bytea;
  good_hash text := encode(sha256('evidence-plaintext'::bytea), 'hex');
  bad_hash text := encode(sha256('tampered'::bytea), 'hex');
  -- 진위확인 토큰 (bootstrap 이 요구한다)
  tok_exp timestamptz; tok_sup text; tok_buy text; tok_fin text; tok_out text;
  tok_nobody text; tok_expired text; tok_exp_past timestamptz;
  bva_id bigint;
  ti_sup public.tax_invoices; ti_buy public.tax_invoices; approval text;
  ti_agg public.tax_invoices; agg_eom date; agg_approval text;
  -- 작업 변수
  n integer; v_amount numeric; txt text; flag boolean; raised boolean;
  rec record;
begin
  -- ===========================================================================
  -- 픽스처 (postgres 권한)
  -- ===========================================================================
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data,
    confirmation_token, recovery_token, email_change_token_new, email_change,
    email_change_token_current, email_change_confirm_status, phone_change,
    phone_change_token, reauthentication_token, is_sso_user, is_anonymous)
  select '00000000-0000-0000-0000-000000000000', s.id, 'authenticated', 'authenticated', s.email,
    extensions.crypt('AssertTest2026!', extensions.gen_salt('bf')),
    now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb,
    '', '', '', '', '', 0, '', '', '', false, false
  from (values
    (u_sup, 'assert-sup@test.local'),
    (u_buy, 'assert-buy@test.local'),
    (u_fin, 'assert-fin@test.local'),
    (u_out, 'assert-out@test.local'),
    (u_nobody, 'assert-nobody@test.local')
  ) as s(id, email);

  -- 진위확인 토큰은 app.business_verification_token 으로만 만들 수 있고, 그 함수는
  -- authenticated 에게 revoke 되어 있다. 그래서 role 을 바꾸기 전(postgres 권한)에 만들어 둔다.
  -- 이 테스트는 국세청 API 를 호출하지 않는다 — 검증이 DB 에서 강제되는지만 본다.
  tok_exp := now() + interval '10 minutes';
  tok_sup := app.business_verification_token('8881112222', date '2010-01-01', '대표A', u_sup, tok_exp);
  tok_buy := app.business_verification_token('9992223331', date '2009-02-02', '대표B', u_buy, tok_exp);
  tok_fin := app.business_verification_token('5554446664', date '2008-03-03', '대표C', u_fin, tok_exp);
  tok_out := app.business_verification_token('6667778881', date '2012-05-05', '대표D', u_out, tok_exp);

  -- 12번 그룹(진위확인 강제)에서 쓸 토큰. u_nobody 는 끝까지 소속 기업이 없어야 하므로
  -- 아래 시도는 모두 실패해야 한다.
  tok_exp_past := now() - interval '1 minute';
  tok_nobody := app.business_verification_token('7778889990', date '2015-06-06', '대표E', u_nobody, tok_exp);
  tok_expired := app.business_verification_token('7778889990', date '2015-06-06', '대표E', u_nobody, tok_exp_past);

  perform set_config('role', 'authenticated', true);

  perform set_config('request.jwt.claims', json_build_object('sub', u_sup::text)::text, true);
  select id into co_sup from public.bootstrap_company_and_owner(
    '8881112222', '단정협력사', '대표A', 'supplier', '담당A',
    date '2010-01-01', tok_sup, tok_exp, 3::smallint, null, null);

  perform set_config('request.jwt.claims', json_build_object('sub', u_buy::text)::text, true);
  select id into co_buy from public.bootstrap_company_and_owner(
    '9992223331', '단정구매기업', '대표B', 'buyer', '담당B',
    date '2009-02-02', tok_buy, tok_exp, 1::smallint, null, null);

  perform set_config('request.jwt.claims', json_build_object('sub', u_fin::text)::text, true);
  select id into co_fin from public.bootstrap_company_and_owner(
    '5554446664', '단정은행', '대표C', 'financial_institution', '담당C',
    date '2008-03-03', tok_fin, tok_exp, null, null, null);

  -- 협력사 기준 데이터
  perform set_config('request.jwt.claims', json_build_object('sub', u_sup::text)::text, true);
  perform public.set_encryption_salt('YXNzZXJ0LXRlc3Qtc2FsdA==');

  insert into public.items (company_id, item_code, name, unit, item_type, safety_stock)
  values (co_sup, 'A-1', '완제품A', 'EA', 'finished_goods', 10) returning id into item_a;

  insert into public.partners (company_id, partner_company_id, name,
    business_registration_number, partner_type, payment_method, payment_term_days)
  values (co_sup, co_buy, '단정구매기업', '9992223331', 'customer', 'promissory_note', 60)
  returning id into p_customer;

  insert into public.partners (company_id, name, business_registration_number, partner_type)
  values (co_sup, '단정공급사', '4040404040', 'vendor') returning id into p_vendor;

  -- 미가입 거래처 (나중에 자동 연결 테스트용)
  insert into public.partners (company_id, name, business_registration_number, partner_type)
  values (co_sup, '단정미가입', '6667778881', 'customer') returning id into p_unlinked;

  select id into tx_in from public.record_inbound_transaction(
    item_a, p_vendor, 100, 1000, current_date - 10, null, null, 'ST-IN', null, null);
  select id into tx_out1 from public.record_outbound_transaction(
    item_a, p_customer, 30, 1500, current_date - 5, null, null, 'ST-1', 'PO-1', '2026-0001');
  select id into tx_out2 from public.record_outbound_transaction(
    item_a, p_customer, 20, 1500, current_date - 3, null, null, 'ST-2', null, null);
  select id into tx_unlinked from public.record_outbound_transaction(
    item_a, p_unlinked, 10, 1500, current_date - 1, null, null, 'ST-3', null, null);

  -- 구매기업 전용 품목 (테넌트 격리 확인용)
  perform set_config('request.jwt.claims', json_build_object('sub', u_buy::text)::text, true);
  insert into public.items (company_id, item_code, name, unit, item_type)
  values (co_buy, 'B-1', '구매기업품목', 'EA', 'raw_material') returning id into item_b;

  -- ===========================================================================
  -- 1. 테넌트 격리
  -- ===========================================================================
  perform set_config('request.jwt.claims', json_build_object('sub', u_buy::text)::text, true);

  select count(*) into n from public.items where company_id = co_sup;
  if n <> 0 then raise exception '[1-1] 타 테넌트 품목 누출 (%)', n; end if;

  -- 상대 기업은 '자기를 가리키는' 거래처 레코드만 볼 수 있다 (거래관계 확인에 필요하다).
  -- 그 밖의 거래처(다른 매입처·미가입 거래처)는 보이지 않아야 한다.
  select count(*) into n from public.partners;
  if n <> 1 then raise exception '[1-2] 구매기업의 거래처 가시성 % (기대 1)', n; end if;
  select count(*) into n from public.partners where partner_company_id is distinct from co_buy;
  if n <> 0 then raise exception '[1-3] 자기와 무관한 거래처가 보임 (%)', n; end if;

  -- 확인 요청을 받은 출고만 보여야 한다 (입고·미연결 거래처 출고는 비공개)
  select count(*) into n from public.inventory_transactions;
  if n <> 2 then raise exception '[1-4] 구매기업의 원장 가시성 % (기대 2: 확인요청 받은 출고 2건)', n; end if;

  -- ===========================================================================
  -- 2. 확인 절차의 무결성
  -- ===========================================================================
  perform set_config('request.jwt.claims', json_build_object('sub', u_sup::text)::text, true);

  raised := false;
  begin
    insert into public.delivery_confirmations (inventory_transaction_id, confirming_company_id)
    values (tx_in, co_sup);
  exception when others then raised := sqlerrm like 'self_confirmation_not_allowed%';
  end;
  if not raised then raise exception '[2-1] 자가 확인이 차단되지 않음'; end if;

  raised := false;
  begin update public.partners set verification_status = 'verified' where id = p_customer;
  exception when others then raised := sqlerrm like 'verification_requires_counterparty%';
  end;
  if not raised then raise exception '[2-2] 자가 거래관계 검증이 차단되지 않음'; end if;

  raised := false;
  begin perform public.record_outbound_transaction(item_a, p_customer, 99999, 1500, current_date);
  exception when others then raised := sqlerrm like 'insufficient_stock%';
  end;
  if not raised then raise exception '[2-3] 재고 부족 출고가 허용됨'; end if;

  -- 구매기업이 확인 → 이후 원장 불변
  perform set_config('request.jwt.claims', json_build_object('sub', u_buy::text)::text, true);
  select id into conf1 from public.delivery_confirmations where inventory_transaction_id = tx_out1;
  perform public.confirm_delivery(conf1, 'confirm');

  raised := false;
  begin perform public.confirm_delivery(conf1, 'dispute', '중복');
  exception when others then raised := sqlerrm like 'confirmation_already_resolved%';
  end;
  if not raised then raise exception '[2-4] 중복 확인이 허용됨'; end if;

  perform set_config('request.jwt.claims', json_build_object('sub', u_sup::text)::text, true);
  raised := false;
  begin update public.inventory_transactions set quantity = 1 where id = tx_out1;
  exception when others then raised := sqlerrm like 'confirmed_delivery_is_immutable%';
  end;
  if not raised then raise exception '[2-5] 확인된 납품 기록이 수정됨'; end if;

  -- ===========================================================================
  -- 3. 증빙(해시 커밋먼트)
  -- ===========================================================================
  select id into hash1 from public.register_data_hash(
    'tax_invoice', 'inventory_transaction', tx_out1, good_hash,
    co_sup::text || '/tax_invoice/a.enc');

  raised := false;
  begin perform public.register_data_hash(
    'tax_invoice', 'inventory_transaction', tx_out2, good_hash, co_buy::text || '/x.enc');
  exception when others then raised := sqlerrm like 'storage_path_tenant_mismatch%';
  end;
  if not raised then raise exception '[3-1] 타 테넌트 저장 경로가 허용됨'; end if;

  raised := false;
  begin perform public.register_data_hash(
    'tax_invoice', 'inventory_transaction', gen_random_uuid(), good_hash, null);
  exception when others then raised := sqlerrm like 'source_not_found%';
  end;
  if not raised then raise exception '[3-2] 근거 없는 해시 등록이 허용됨'; end if;

  raised := false;
  begin update public.data_hashes set hash_value = bad_hash where id = hash1;
  exception when others then raised := true;
  end;
  if not raised then raise exception '[3-3] 해시가 수정됨'; end if;

  raised := false;
  begin delete from public.data_hashes where id = hash1;
  exception when others then raised := true;
  end;
  select count(*) into n from public.data_hashes where id = hash1;
  if not raised or n <> 1 then raise exception '[3-4] 해시가 삭제됨'; end if;

  raised := false;
  begin update public.inventory_transactions set statement_no = 'X' where id = tx_out2;
  exception when others then raised := true;
  end;
  -- tx_out2 는 확인 대기 상태이고 해시도 없으므로 수정이 허용되어야 한다
  if raised then raise exception '[3-5] 확인 전 원장 수정이 막혔다 (허용되어야 한다)'; end if;

  select id into hash_oos from public.register_data_hash(
    'transaction_statement', 'inventory_transaction', tx_out2, bad_hash, null);

  raised := false;
  begin update public.inventory_transactions set statement_no = 'Y' where id = tx_out2;
  exception when others then raised := sqlerrm like 'hashed_evidence_is_immutable%';
  end;
  if not raised then raise exception '[3-6] 해시 등록된 원장이 수정됨'; end if;

  -- ===========================================================================
  -- 4. 감사 로그 불변성
  -- ===========================================================================
  select count(*) into n from public.audit_logs;
  if n < 5 then raise exception '[4-1] 감사 로그가 기록되지 않음 (%)', n; end if;

  raised := false;
  begin update public.audit_logs set action = 'delivery.confirmed';
  exception when others then raised := true; end;
  if not raised then raise exception '[4-2] 감사 로그가 수정됨'; end if;

  raised := false;
  begin delete from public.audit_logs;
  exception when others then raised := true; end;
  if not raised then raise exception '[4-3] 감사 로그가 삭제됨'; end if;

  -- ===========================================================================
  -- 5. 열람 요청 (범위·권한)
  -- ===========================================================================
  raised := false;
  begin perform public.request_data_access(co_buy, array[tx_out1], '부적절');
  exception when others then raised := sqlerrm like 'requester_must_be_financial_institution%';
  end;
  if not raised then raise exception '[5-1] 비금융기관의 열람 요청이 허용됨'; end if;

  perform set_config('request.jwt.claims', json_build_object('sub', u_fin::text)::text, true);

  raised := false;
  begin perform public.request_data_access(co_sup, array[tx_in], '출고 아님');
  exception when others then raised := sqlerrm like 'scope_transaction_not_owned%';
  end;
  if not raised then raise exception '[5-2] 출고가 아닌 기록이 범위에 허용됨'; end if;

  raised := false;
  begin perform public.request_data_access(co_sup, array[tx_out1, item_b], '제3자 섞임');
  exception when others then raised := sqlerrm like 'scope_transaction_not_owned%';
  end;
  if not raised then raise exception '[5-3] 대상 기업 소유가 아닌 항목이 범위에 허용됨'; end if;

  select id into req_ok from public.request_data_access(co_sup, array[tx_out1], '담보대출 심사');
  select id into req_pending from public.request_data_access(co_sup, array[tx_out2], '미승인 유지');

  raised := false;
  begin perform public.resolve_data_access(req_ok, 'approve', 72);
  exception when others then raised := sqlerrm like 'tenant_mismatch%';
  end;
  if not raised then raise exception '[5-4] 금융기관이 자기 요청을 승인함'; end if;

  raised := false;
  begin select count(*) into n from public.get_approved_evidence(req_ok);
  exception when others then raised := sqlerrm like 'access_not_approved%';
  end;
  if not raised then raise exception '[5-5] 미승인 상태에서 열람됨'; end if;

  -- 무관한 제3자는 요청 자체를 볼 수 없다
  perform set_config('request.jwt.claims', json_build_object('sub', u_nobody::text)::text, true);
  select count(*) into n from public.access_requests;
  if n <> 0 then raise exception '[5-6] 제3자가 열람 요청을 조회 (%)', n; end if;

  -- 협력사가 승인
  perform set_config('request.jwt.claims', json_build_object('sub', u_sup::text)::text, true);
  perform public.resolve_data_access(req_ok, 'approve', 72);

  raised := false;
  begin perform public.resolve_data_access(req_ok, 'reject');
  exception when others then raised := sqlerrm like 'access_already_resolved%';
  end;
  if not raised then raise exception '[5-7] 중복 승인이 허용됨'; end if;

  -- ===========================================================================
  -- 6. 최소 정보 공개
  -- ===========================================================================
  select count(*) into n
    from pg_proc p, unnest(p.proargnames) as argname
   where p.proname = 'get_approved_evidence' and argname in ('quantity', 'unit_price', 'item_id');
  if n <> 0 then raise exception '[6-1] 최소공개 위반: 수량·단가·품목이 반환 컬럼에 있다'; end if;

  perform set_config('request.jwt.claims', json_build_object('sub', u_fin::text)::text, true);

  select count(*) into n from public.inventory_transactions;
  if n <> 0 then raise exception '[6-2] 금융기관이 원장 행에 직접 접근 (%)', n; end if;

  select count(*) into n from public.data_hashes;
  if n <> 0 then raise exception '[6-3] 금융기관이 해시 레코드를 조회 (%)', n; end if;

  select count(*), max(amount) into n, v_amount from public.get_approved_evidence(req_ok);
  if n <> 1 then raise exception '[6-4] 승인 범위 열람 결과 % 건 (기대 1)', n; end if;
  if v_amount <> 45000 then raise exception '[6-5] 채권 금액 % (기대 45000)', v_amount; end if;

  -- ===========================================================================
  -- 7. 봉인 전달 (종단간)
  -- ===========================================================================
  raised := false;
  begin perform public.register_public_key(jwk || jsonb_build_object('d', 'c2VjcmV0'));
  exception when others then raised := sqlerrm like 'private_key_rejected%';
  end;
  if not raised then raise exception '[7-1] 비밀키 성분이 포함된 JWK 가 저장됨'; end if;

  perform public.register_public_key(jwk);

  perform set_config('request.jwt.claims', json_build_object('sub', u_sup::text)::text, true);

  raised := false;
  begin perform public.seal_evidence_transfer(req_ok, hash1, 'bad/path.sealed', 'a2V5', 'aXY=', 10);
  exception when others then raised := sqlerrm like 'storage_path_mismatch%';
  end;
  if not raised then raise exception '[7-2] 잘못된 전달 경로가 허용됨'; end if;

  raised := false;
  begin perform public.seal_evidence_transfer(req_pending, hash_oos,
    co_fin::text || '/' || req_pending::text || '/x.sealed', 'a2V5', 'aXY=', 10);
  exception when others then raised := sqlerrm like 'access_not_approved%';
  end;
  if not raised then raise exception '[7-3] 미승인 요청으로 전달이 생성됨'; end if;

  raised := false;
  begin perform public.seal_evidence_transfer(req_ok, hash_oos,
    co_fin::text || '/' || req_ok::text || '/y.sealed', 'a2V5', 'aXY=', 10);
  exception when others then raised := sqlerrm like 'source_out_of_scope%';
  end;
  if not raised then raise exception '[7-4] 승인 범위 밖 증빙이 전달됨'; end if;

  select id into transfer1 from public.seal_evidence_transfer(req_ok, hash1,
    co_fin::text || '/' || req_ok::text || '/s1.sealed', 'd3JhcA==', 'aXZpdml2', 100);
  select id into transfer2 from public.seal_evidence_transfer(req_ok, hash1,
    co_fin::text || '/' || req_ok::text || '/s2.sealed', 'd3JhcDI=', 'aXZpdml2', 100);

  raised := false;
  begin perform public.record_transfer_verification(transfer1, good_hash);
  exception when others then raised := sqlerrm like 'tenant_mismatch%';
  end;
  if not raised then raise exception '[7-5] 발신자가 자기 전달을 검증함'; end if;

  perform set_config('request.jwt.claims', json_build_object('sub', u_fin::text)::text, true);

  select * into rec from public.get_evidence_inbox() where transfer_id = transfer1;
  if rec.commitment_hash <> good_hash then raise exception '[7-6] 커밋먼트 해시 불일치'; end if;
  if rec.wrapped_key is null or rec.storage_path is null then
    raise exception '[7-7] 유효 기간 내인데 봉인 키·경로가 제공되지 않음';
  end if;

  select matched into flag from public.record_transfer_verification(transfer1, bad_hash);
  if flag then raise exception '[7-8] 불일치가 일치로 판정됨'; end if;

  raised := false;
  begin perform public.record_transfer_verification(transfer1, good_hash);
  exception when others then raised := sqlerrm like 'transfer_already_verified%';
  end;
  if not raised then raise exception '[7-9] 재검증이 허용됨'; end if;

  select matched into flag from public.record_transfer_verification(transfer2, good_hash);
  if not flag then raise exception '[7-10] 일치가 불일치로 판정됨'; end if;

  raised := false;
  begin delete from public.evidence_transfers where id = transfer2;
  exception when others then raised := true; end;
  select count(*) into n from public.evidence_transfers where id = transfer2;
  if not raised or n <> 1 then raise exception '[7-11] 전달 기록이 삭제됨'; end if;

  -- ===========================================================================
  -- 8. 키 자료
  -- ===========================================================================
  perform set_config('request.jwt.claims', json_build_object('sub', u_sup::text)::text, true);

  txt := public.set_encryption_salt('ZGlmZmVyZW50LXNhbHQtMQ==');
  if txt <> 'YXNzZXJ0LXRlc3Qtc2FsdA==' then
    raise exception '[8-1] salt 가 두 번 설정됨 (%)', txt;
  end if;

  raised := false;
  begin update public.companies set encryption_salt = 'b3RoZXItc2FsdC12YWx1ZQ==' where id = co_sup;
  exception when others then raised := sqlerrm like 'immutable_encryption_salt%';
  end;
  if not raised then raise exception '[8-2] salt 변경이 차단되지 않음'; end if;

  raised := false;
  begin update public.companies set company_type = 'financial_institution' where id = co_sup;
  exception when others then raised := sqlerrm like 'immutable_company_type%';
  end;
  if not raised then raise exception '[8-3] 기업 유형 변경(권한 상승)이 허용됨'; end if;

  -- ===========================================================================
  -- 9. 거래처 자동 연결
  -- ===========================================================================
  perform set_config('request.jwt.claims', json_build_object('sub', u_out::text)::text, true);
  perform public.bootstrap_company_and_owner(
    '6667778881', '단정미가입', '대표D', 'buyer', '담당D',
    date '2012-05-05', tok_out, tok_exp, 2::smallint, null, null);

  select count(*) into n from public.partners
   where id = p_unlinked and partner_company_id is not null;
  if n <> 1 then raise exception '[9-1] 사업자등록번호 일치 거래처가 자동 연결되지 않음'; end if;

  select count(*) into n from public.partners
   where id = p_unlinked and verification_status = 'unverified';
  if n <> 1 then raise exception '[9-2] 자동 연결이 확인 상태를 변경했다'; end if;

  raised := false;
  begin update public.partners set name = '조작' where id = p_unlinked;
  exception when others then raised := sqlerrm like 'counterparty_may_only_update_verification%';
  end;
  if not raised then raise exception '[9-3] 연결된 상대 기업이 거래처 정보를 수정함'; end if;

  perform set_config('request.jwt.claims', json_build_object('sub', u_sup::text)::text, true);
  select public.request_delivery_confirmations(p_unlinked) into n;
  if n <> 1 then raise exception '[9-4] 과거 납품 백필 % 건 (기대 1)', n; end if;

  select public.request_delivery_confirmations(p_unlinked) into n;
  if n <> 0 then raise exception '[9-5] 중복 백필 % 건 (기대 0)', n; end if;

  -- ===========================================================================
  -- 10. 직원 초대
  -- ===========================================================================
  select id into inv1 from public.invite_user('Assert-Buy@test.LOCAL', 'staff');

  raised := false;
  begin perform public.invite_user('assert-sup@test.local', 'staff');
  exception when others then raised := sqlerrm like 'user_already_member%';
  end;
  if not raised then raise exception '[10-1] 기존 구성원 초대가 허용됨'; end if;

  -- 초대 이메일과 다른 계정은 수락할 수 없다 (u_nobody 는 assert-nobody@…)
  perform set_config('request.jwt.claims', json_build_object('sub', u_nobody::text)::text, true);
  select count(*) into n from public.get_my_invitations();
  if n <> 0 then raise exception '[10-2] 남의 초대가 조회됨 (%)', n; end if;

  raised := false;
  begin perform public.accept_invitation(inv1, '침입자');
  exception when others then raised := sqlerrm like 'invitation_email_mismatch%';
  end;
  if not raised then raise exception '[10-3] 이메일 불일치 계정이 합류함'; end if;

  -- ===========================================================================
  -- 12. 사업자등록 진위확인 강제
  -- ===========================================================================
  -- 핵심: 검증이 애플리케이션이 아니라 DB 에서 강제되는가.
  -- bootstrap_company_and_owner 는 authenticated 에게 열려 있으므로, PostgREST 로
  -- 직접 호출해도 서명 토큰 없이는 통과하지 못해야 한다.
  perform set_config('request.jwt.claims', json_build_object('sub', u_nobody::text)::text, true);

  begin
    raised := false;
    perform public.bootstrap_company_and_owner(
      '7778889990', '무단등록', '대표E', 'supplier', '담당E',
      date '2015-06-06', null, null, 3::smallint, null, null);
  exception when others then raised := sqlerrm like 'business_verification%';
  end;
  if not raised then raise exception '[12-1] 토큰 없이 기업이 등록됨'; end if;

  begin
    raised := false;
    perform public.bootstrap_company_and_owner(
      '7778889990', '무단등록', '대표E', 'supplier', '담당E',
      date '2015-06-06', md5(random()::text) || md5(random()::text), tok_exp,
      3::smallint, null, null);
  exception when others then raised := sqlerrm like 'business_verification%';
  end;
  if not raised then raise exception '[12-2] 위조 토큰으로 기업이 등록됨'; end if;

  -- 토큰은 발급 대상 사용자에게 묶인다. 남의 토큰을 주워 써도 통과하지 못한다.
  begin
    raised := false;
    perform public.bootstrap_company_and_owner(
      '8881112222', '남의번호', '대표A', 'supplier', '담당E',
      date '2010-01-01', tok_sup, tok_exp, 3::smallint, null, null);
  exception when others then raised := sqlerrm like 'business_verification%';
  end;
  if not raised then raise exception '[12-3] 타인에게 발급된 토큰이 통과함'; end if;

  begin
    raised := false;
    perform public.bootstrap_company_and_owner(
      '7778889990', '무단등록', '대표E', 'supplier', '담당E',
      date '2015-06-06', tok_expired, tok_exp_past, 3::smallint, null, null);
  exception when others then raised := sqlerrm like 'business_verification%';
  end;
  if not raised then raise exception '[12-4] 만료된 토큰이 통과함'; end if;

  -- 만료시각이 서명 대상이므로, 만료를 미래로 바꿔 재사용할 수 없다.
  begin
    raised := false;
    perform public.bootstrap_company_and_owner(
      '7778889990', '무단등록', '대표E', 'supplier', '담당E',
      date '2015-06-06', tok_expired, tok_exp, 3::smallint, null, null);
  exception when others then raised := sqlerrm like 'business_verification%';
  end;
  if not raised then raise exception '[12-5] 만료시각을 늘린 토큰이 통과함'; end if;

  -- 개업일자도 서명 대상이다. 확인받은 값과 다른 값으로 등록할 수 없다.
  begin
    raised := false;
    perform public.bootstrap_company_and_owner(
      '7778889990', '무단등록', '대표E', 'supplier', '담당E',
      date '2016-07-07', tok_nobody, tok_exp, 3::smallint, null, null);
  exception when others then raised := sqlerrm like 'business_verification%';
  end;
  if not raised then raise exception '[12-6] 서명과 다른 개업일자가 통과함'; end if;

  select count(*) into n from public.users u where u.id = u_nobody;
  if n <> 0 then raise exception '[12-7] 실패했어야 할 등록으로 사용자가 만들어짐'; end if;

  -- 클라이언트는 토큰을 만들 수 없다 (서명 키에 접근할 수 없다)
  begin
    raised := false;
    perform app.business_verification_token(
      '7778889990', date '2015-06-06', '대표E', u_nobody, tok_exp);
  exception when others then raised := true;
  end;
  if not raised then raise exception '[12-8] authenticated 가 토큰을 직접 만들 수 있다'; end if;

  begin
    raised := false;
    perform count(*) from vault.decrypted_secrets;
  exception when others then raised := true;
  end;
  if not raised then raise exception '[12-9] authenticated 가 서명 키를 읽을 수 있다'; end if;

  -- 성공 기록('matched')도 토큰이 있어야 남길 수 있다. 그렇지 않으면
  -- 사칭 시도를 성공 기록으로 덮어쓸 수 있다.
  begin
    raised := false;
    perform public.record_business_verification_attempt(
      '7778889990', 'matched', '위조 시도');
  exception when others then raised := sqlerrm like 'business_verification%';
  end;
  if not raised then raise exception '[12-10] 토큰 없이 matched 기록이 남았다'; end if;

  -- 실패 기록은 남길 수 있어야 한다 (사칭 시도 추적의 근거)
  select public.record_business_verification_attempt(
    '7778889990', 'mismatched', '확인할 수 없습니다.') into bva_id;
  if bva_id is null then raise exception '[12-11] 실패 기록이 남지 않는다'; end if;

  begin
    raised := false;
    update public.business_verification_attempts set outcome = 'matched' where id = bva_id;
  exception when others then raised := true;
  end;
  if not raised then raise exception '[12-12] 진위확인 기록이 수정됨'; end if;

  begin
    raised := false;
    delete from public.business_verification_attempts where id = bva_id;
  exception when others then raised := true;
  end;
  if not raised then raise exception '[12-13] 진위확인 기록이 삭제됨'; end if;

  -- 통과해 만들어진 기업에는 검증 시각이 남고, 그 값은 고칠 수 없다.
  perform set_config('request.jwt.claims', json_build_object('sub', u_sup::text)::text, true);

  select business_verified_at is not null into flag from public.companies where id = co_sup;
  if not flag then raise exception '[12-14] 검증 시각이 기록되지 않았다'; end if;

  begin
    raised := false;
    update public.companies set business_verified_at = null where id = co_sup;
  exception when others then raised := sqlerrm like 'immutable_business_verification%';
  end;
  if not raised then raise exception '[12-15] 검증 기록을 지울 수 있다'; end if;

  begin
    raised := false;
    update public.companies set business_start_date = current_date where id = co_sup;
  exception when others then raised := sqlerrm like 'immutable_business_start_date%';
  end;
  if not raised then raise exception '[12-16] 개업일자를 바꿀 수 있다'; end if;

  -- append-only 보호가 계정 삭제를 막아서는 안 된다.
  -- 문장 단위 트리거는 대상 행이 0건이어도 발동하므로, 사용자 테이블을 가리키는
  -- FK 의 참조 동작(SET NULL / CASCADE)이 그 트리거에 걸리면 계정 삭제가 영구히 막힌다.
  -- (0036 에서 사용자 FK 를 떼어 해결했다. 기록과 행위자 id 는 그대로 남는다.)
  perform set_config('role', 'none', true);

  begin
    raised := false;
    delete from auth.users where id = u_nobody;
  exception when others then raised := true;
  end;
  if raised then raise exception '[12-17] append-only 보호가 계정 삭제를 막는다'; end if;

  select count(*) into n from public.business_verification_attempts where id = bva_id;
  if n <> 1 then raise exception '[12-18] 계정 삭제로 진위확인 기록이 사라졌다'; end if;

  select count(*) into n
    from public.business_verification_attempts
   where id = bva_id and attempted_by = u_nobody;
  if n <> 1 then raise exception '[12-19] 계정 삭제로 행위자 정보가 지워졌다'; end if;

  -- ===========================================================================
  -- 13. 알림 메일 (수신자 주소 비공개 · 본래 작업 보호)
  -- ===========================================================================
  -- 이 테스트는 메일을 실제로 보내지 않는다. pg_net 은 요청을 큐 테이블에 넣으므로
  -- BEGIN … ROLLBACK 안에서는 발송이 취소된다(확인함: 롤백 후 응답 행 0건).

  -- 아웃박스에는 수신자 주소가 들어 있다. 어떤 테넌트도 읽을 수 없어야 한다 —
  -- 읽을 수 있으면 "거래처를 만들고 출고를 찍어 상대 기업 관리자 메일을 수집"이 가능해진다.
  if has_table_privilege('authenticated', 'public.notification_outbox', 'select') then
    raise exception '[13-1] authenticated 가 알림 아웃박스를 읽을 수 있다';
  end if;
  if has_table_privilege('anon', 'public.notification_outbox', 'select') then
    raise exception '[13-2] anon 이 알림 아웃박스를 읽을 수 있다';
  end if;

  -- 수신자 조회와 발송 함수도 앱 롤에서 닿을 수 없어야 한다
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', u_sup::text)::text, true);

  begin
    raised := false;
    perform app.company_admin_emails(co_buy);
  exception when others then raised := true;
  end;
  if not raised then raise exception '[13-3] 타 기업 관리자 이메일을 조회할 수 있다'; end if;

  begin
    raised := false;
    perform app.enqueue_notification('user.invited', 'x@example.org', '제목', '본문');
  exception when others then raised := true;
  end;
  if not raised then raise exception '[13-4] 임의 발송이 가능하다'; end if;

  perform set_config('role', 'none', true);

  -- 발송 설정이 없어도 초대·확인 요청 자체는 성립해야 한다(알림은 부가 기능)
  select count(*) into n from public.user_invitations where id = inv1;
  if n <> 1 then raise exception '[13-5] 알림 때문에 초대가 생성되지 않았다'; end if;

  select count(*) into n
    from public.notification_outbox
   where kind = 'user.invited' and to_email = 'assert-buy@test.local';
  if n <> 1 then raise exception '[13-6] 초대 알림이 기록되지 않았다 (%)', n; end if;

  select count(*) into n
    from public.notification_outbox
   where status not in ('skipped', 'pending', 'sent', 'failed', 'unknown');
  if n <> 0 then raise exception '[13-7] 알 수 없는 발송 상태가 있다'; end if;

  -- 납품 확인 요청은 건마다 메일이 나가면 스팸이 된다. 같은 공급사 건은 1시간에 한 통.
  -- 픽스처에서 확인 요청을 2건(tx_out1, tx_out2) 만들었으므로 1건만 남아야 한다.
  select count(*) into n
    from public.notification_outbox
   where kind = 'delivery.confirmation_requested' and target_company_id = co_buy;
  if n <> 1 then raise exception '[13-8] 납품 확인 알림 중복 방지 실패 (% 건)', n; end if;

  -- 열람 요청은 건마다 알려야 한다(중복 방지 대상이 아니다). 픽스처에서 2건.
  select count(*) into n
    from public.notification_outbox
   where kind = 'access.requested' and target_company_id = co_sup;
  if n <> 2 then raise exception '[13-9] 열람 요청 알림 % 건 (기대 2)', n; end if;

  -- ===========================================================================
  -- 14. 세금계산서 대조
  -- ===========================================================================
  -- 핵심: 공급자 혼자서는 확인을 만들 수 없다. 구매기업이 자기 매입계산서를 올려야
  -- 비로소 성립한다. 그 경계가 DB 에서 강제되는지 본다.
  approval := to_char(current_date - 3, 'YYYYMMDD') || '1111111100000001';

  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', u_sup::text)::text, true);

  -- 승인번호 앞 8자리는 작성연월일이다
  begin
    raised := false;
    perform public.register_tax_invoice(
      'supplier', '199901011111111100000009', current_date - 3,
      '8881112222', '9992223331', 30000, 3000);
  exception when others then raised := sqlerrm like 'approval_number_date_mismatch%';
  end;
  if not raised then raise exception '[14-1] 작성일자와 다른 승인번호가 통과함'; end if;

  -- 공급자가 '자기가 판 거래'의 매입계산서를 만들 수는 없다.
  -- (자기가 산 거래의 매입계산서는 당연히 정상이다 — 막는 것은 역할 사칭뿐이다.)
  -- 이 검사가 자가 확인 경로를 닫는다.
  begin
    raised := false;
    perform public.register_tax_invoice(
      'buyer', approval, current_date - 3, '8881112222', '9992223331', 30000, 3000);
  exception when others then raised := sqlerrm like 'tax_invoice_role_mismatch%';
  end;
  if not raised then raise exception '[14-2] 공급자가 남의 자리에서 매입계산서를 등록함'; end if;

  -- 매출계산서 등록 → 자사 원장에 자동 연결
  select * into ti_sup from public.register_tax_invoice(
    'supplier', approval, current_date - 3, '8881112222', '9992223331', 30000, 3000);
  select count(*) into n
    from public.tax_invoice_matches
   where tax_invoice_id = ti_sup.id and inventory_transaction_id = tx_out2;
  if n <> 1 then raise exception '[14-3] 매출계산서가 원장에 연결되지 않았다'; end if;

  -- 같은 테넌트가 같은 승인번호를 두 번 등록할 수 없다
  begin
    raised := false;
    perform public.register_tax_invoice(
      'supplier', approval, current_date - 3, '8881112222', '9992223331', 30000, 3000);
  exception when others then raised := true;
  end;
  if not raised then raise exception '[14-4] 같은 승인번호가 중복 등록됨'; end if;

  -- 공급자 혼자서는 확인이 성립하지 않는다
  select count(*) into n
    from public.delivery_confirmations
   where inventory_transaction_id = tx_out2 and status = 'confirmed';
  if n <> 0 then raise exception '[14-5] 공급자 등록만으로 확인이 성립했다'; end if;

  -- 금액이 다른 매입계산서는 대조되지 않는다
  perform set_config('request.jwt.claims', json_build_object('sub', u_buy::text)::text, true);
  perform public.register_tax_invoice(
    'buyer', to_char(current_date - 3, 'YYYYMMDD') || '2222222200000002',
    current_date - 3, '8881112222', '9992223331', 99999, 9999);

  select count(*) into n
    from public.delivery_confirmations
   where inventory_transaction_id = tx_out2 and status = 'confirmed';
  if n <> 0 then raise exception '[14-6] 값이 다른 계산서로 확인이 성립했다'; end if;

  -- 구매기업이 같은 값으로 등록하면 확인이 성립한다
  select * into ti_buy from public.register_tax_invoice(
    'buyer', approval, current_date - 3, '8881112222', '9992223331', 30000, 3000);
  if ti_buy.matched_at is null then raise exception '[14-7] 양방향 대조가 성립하지 않았다'; end if;

  select count(*) into n
    from public.delivery_confirmations
   where inventory_transaction_id = tx_out2
     and status = 'confirmed'
     and confirmation_method = 'tax_invoice_match';
  if n <> 1 then raise exception '[14-8] 세금계산서 근거 확인이 기록되지 않았다'; end if;

  -- 대조가 끝난 계산서는 증거다. 지울 수 없다.
  -- RLS 는 예외를 던지지 않고 행을 걸러내므로 '예외가 났는가'가 아니라
  -- '행이 그대로 있는가'로 확인한다.
  begin
    delete from public.tax_invoices where id = ti_buy.id;
  exception when others then null;
  end;
  select count(*) into n from public.tax_invoices where id = ti_buy.id;
  if n <> 1 then raise exception '[14-9] 대조된 계산서가 삭제됨'; end if;

  -- 내용은 처음부터 끝까지 바꿀 수 없다 (UPDATE 권한 자체가 없다)
  begin
    update public.tax_invoices set supply_amount = 1 where id = ti_buy.id;
  exception when others then null;
  end;
  select count(*) into n from public.tax_invoices where id = ti_buy.id and supply_amount = 30000;
  if n <> 1 then raise exception '[14-10] 세금계산서 내용이 수정됨'; end if;

  -- 남의 계산서는 보이지 않는다
  select count(*) into n from public.tax_invoices where company_id = co_sup;
  if n <> 0 then raise exception '[14-11] 타 테넌트 세금계산서가 보임 (%)', n; end if;

  perform set_config('role', 'none', true);

  -- ===========================================================================
  -- 11. anon 권한
  -- ===========================================================================
  perform set_config('role', 'none', true);

  select count(*) into n
    from pg_class c join pg_namespace ns on ns.oid = c.relnamespace
   where ns.nspname = 'public' and c.relkind in ('r','v')
     and has_table_privilege('anon', c.oid, 'SELECT');
  if n <> 0 then raise exception '[11-1] anon 이 읽을 수 있는 관계가 % 개 있다', n; end if;

  select count(*) into n
    from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
   where ns.nspname = 'public' and has_function_privilege('anon', p.oid, 'EXECUTE');
  if n <> 0 then raise exception '[11-2] anon 이 실행할 수 있는 함수가 % 개 있다', n; end if;

  select count(*) into n
    from pg_class c join pg_namespace ns on ns.oid = c.relnamespace
   where ns.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity;
  if n <> 0 then raise exception '[11-3] RLS 가 없는 테이블이 % 개 있다', n; end if;

  -- ===========================================================================
  -- 15. 월합계 세금계산서
  -- ===========================================================================
  -- 이 그룹은 납품을 더 만들기 때문에 맨 끝에 둔다. 앞선 건수 단정들이 이미 끝난 뒤여야
  -- 영향을 주지 않는다.
  --
  -- 두 달 전을 쓴다. 픽스처의 납품(current_date -3, -5)이 오늘 날짜에 따라 이번 달이나
  -- 지난 달에 걸릴 수 있어, 그 달을 피해야 후보 집합이 깨끗하다.
  agg_eom := (date_trunc('month', current_date) - interval '1 month' - interval '1 day')::date;
  agg_approval := to_char(agg_eom, 'YYYYMMDD') || '3333333300000003';

  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', u_sup::text)::text, true);

  -- 금액이 모두 같은 납품 3건. 단건 일치 후보가 셋이므로 '정확히 하나'가 아니고,
  -- 따라서 월합계 경로로 넘어가야 한다.
  perform public.record_outbound_transaction(
    item_a, p_customer, 10, 1500, date_trunc('month', agg_eom)::date + 4);
  perform public.record_outbound_transaction(
    item_a, p_customer, 10, 1500, date_trunc('month', agg_eom)::date + 11);
  perform public.record_outbound_transaction(
    item_a, p_customer, 10, 1500, date_trunc('month', agg_eom)::date + 19);

  select * into ti_agg from public.register_tax_invoice(
    'supplier', agg_approval, agg_eom, '8881112222', '9992223331', 45000, 4500);

  select count(*) into n from public.tax_invoice_matches where tax_invoice_id = ti_agg.id;
  if n <> 3 then raise exception '[15-1] 월합계가 % 건에만 연결됨 (기대 3)', n; end if;

  if ti_agg.matched_at is null then raise exception '[15-2] 월합계 계산서가 대조되지 않았다'; end if;

  -- 한 납품이 두 장에 잡히면 이중 증빙이 된다
  begin
    raised := false;
    perform public.register_tax_invoice(
      'supplier', to_char(agg_eom, 'YYYYMMDD') || '4444444400000004',
      agg_eom, '8881112222', '9992223331', 45000, 4500);
  exception when others then raised := true;
  end;
  select count(*) into n
    from public.tax_invoice_matches m
    join public.inventory_transactions it on it.id = m.inventory_transaction_id
   where it.transaction_date >= date_trunc('month', agg_eom)::date
     and it.transaction_date <= agg_eom;
  if n <> 3 then raise exception '[15-3] 같은 납품이 두 장에 연결됨 (% 건)', n; end if;

  -- 구매기업이 같은 값으로 등록하면 3건이 한꺼번에 확인된다
  perform set_config('request.jwt.claims', json_build_object('sub', u_buy::text)::text, true);
  perform public.register_tax_invoice(
    'buyer', agg_approval, agg_eom, '8881112222', '9992223331', 45000, 4500);

  perform set_config('role', 'none', true);

  select count(*) into n
    from public.delivery_confirmations dc
    join public.tax_invoice_matches m on m.inventory_transaction_id = dc.inventory_transaction_id
   where m.tax_invoice_id = ti_agg.id
     and dc.status = 'confirmed'
     and dc.confirmation_method = 'tax_invoice_match';
  if n <> 3 then raise exception '[15-4] 월합계 확인이 % 건 (기대 3)', n; end if;

  -- 연결은 한 번 생기면 바꿀 수 없다
  begin
    raised := false;
    update public.tax_invoice_matches set inventory_transaction_id = tx_in
     where tax_invoice_id = ti_agg.id;
  exception when others then raised := true;
  end;
  if not raised then raise exception '[15-5] 세금계산서 연결이 수정됨'; end if;

  -- 채권 요약이 월합계를 중복 집계하지 않는다
  -- (계산서 한 장에 납품 3건이므로, 계산서를 직접 조인하면 금액이 부풀어 오른다)
  select total_amount into v_amount from public.receivable_summary where company_id = co_sup;
  if v_amount <> 45000 + 45000 + 30000 + 15000 then
    raise exception '[15-6] 채권 합계가 % (기대 135000) — 중복 집계 의심', v_amount;
  end if;

  raise notice 'ALL ASSERTIONS PASSED';
end;
$$;

rollback;
