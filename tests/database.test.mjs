import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID, createHash } from 'node:crypto';
import { testDatabase } from './helpers/database.mjs';

test('ERP sessions expire at server-side idle and absolute limits and cannot be revived',async()=>{
  const db=await testDatabase();
  const customer=randomUUID(),operator=randomUUID(),customerSession=randomUUID(),operatorSession=randomUUID(),company=randomUUID();
  async function useSession(user,session){
    await db.exec('reset role');
    await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:user,aal:'aal2',session_id:session})]);
    await db.exec('set role authenticated');
  }
  async function active(){return !(await db.query('select public.security_session() value')).rows[0].value.sessionRevoked;}
  async function touch(){return (await db.query('select public.security_session_touch() value')).rows[0].value;}
  try{
    await db.query("insert into auth.users(id,email,email_confirmed_at,is_anonymous) values($1,'customer@test.local',now(),false),($2,'operator@test.local',now(),false)",[customer,operator]);
    await db.query("insert into public.companies(id,name,business_registration_number,representative_name,company_type) values($1,'고객사','8881112222','대표','supplier')",[company]);
    await db.query("insert into public.users(id,company_id,name,email,role) values($1,$2,'담당자','customer@test.local','admin')",[customer,company]);
    await db.query("insert into app.platform_admins(user_id,display_name) values($1,'Operator')",[operator]);
    await db.query('insert into auth.sessions(id,user_id) values($1,$2),($3,$4)',[customerSession,customer,operatorSession,operator]);
    await useSession(customer,customerSession);
    assert.equal(await active(),false,'unregistered pre-release sessions fail closed');
    const registered=await touch();
    assert.equal(registered.active,true);
    assert.equal(Date.parse(registered.idleExpiresAt)-Date.parse(registered.serverNow),30*60_000);
    assert.equal(await active(),true);
    assert.equal((await db.query('select public.security_profile() value')).rows[0].value.id,customer);
    await db.exec('reset role');
    await db.query("update app.session_activity set last_active_at=now()-interval '31 minutes' where session_id=$1",[customerSession]);
    await useSession(customer,customerSession);
    assert.equal(await active(),false);
    await assert.rejects(()=>db.query('select public.security_profile()'),error=>error.code==='42501');
    assert.deepEqual(await touch(),{active:false},'expired idle session cannot be touched back to life');
    await db.exec('reset role');
    await db.query("update app.session_activity set last_active_at=now() where session_id=$1",[customerSession]);
    await db.query("update auth.sessions set created_at=now()-interval '8 hours 1 second' where id=$1",[customerSession]);
    await useSession(customer,customerSession);
    assert.equal(await active(),false,'customer absolute limit uses original Auth session time');
    assert.deepEqual(await touch(),{active:false});

    await useSession(operator,operatorSession);
    const operatorRegistered=await touch();
    assert.equal(operatorRegistered.active,true);
    assert.equal(Date.parse(operatorRegistered.idleExpiresAt)-Date.parse(operatorRegistered.serverNow),15*60_000);
    assert.equal(await active(),true);
    assert.equal((await db.query('select public.platform_admin_session() value')).rows[0].value.userId,operator);
    await db.exec('reset role');
    await db.query("update app.session_activity set last_active_at=now()-interval '16 minutes' where session_id=$1",[operatorSession]);
    await useSession(operator,operatorSession);
    assert.equal(await active(),false,'operator idle limit is shorter');
    await assert.rejects(()=>db.query('select public.platform_admin_session()'),error=>error.code==='42501');
    await db.exec('reset role');
    await db.query("update app.session_activity set last_active_at=now() where session_id=$1",[operatorSession]);
    await db.query("update auth.sessions set created_at=now()-interval '4 hours 1 second' where id=$1",[operatorSession]);
    await useSession(operator,operatorSession);
    assert.equal(await active(),false,'operator absolute limit is shorter');
    assert.deepEqual(await touch(),{active:false});
  }finally{await db.close();}
});

test('business RPC requires the gateway role and grants no raw database access',async()=>{
  const db=await testDatabase();
  try{
    for(const role of ['anon','authenticated','service_role']){
      await db.exec(`reset role; set role ${role}`);
      await assert.rejects(()=>db.query("select public.secure_workspace('state','{}')"),e=>e.code==='42501');
    }
    await db.exec('reset role; set role napum_gateway');
    for(const table of ['public.users','public.companies','public.items','app.ledger_events','app.security_events','auth.users'])await assert.rejects(()=>db.exec(`select * from ${table}`),e=>e.code==='42501');
    await assert.rejects(()=>db.exec("select public.invite_user('test@example.test')"),e=>e.code==='42501');
    await assert.rejects(()=>db.exec("select public.secure_workspace('state','{}')"));
  }finally{await db.close();}
});

test('gateway login inherits the intended function permission without raw table access',async()=>{
  const db=await testDatabase();
  try{
    await db.exec('create role napum_gateway_login login noinherit nosuperuser nocreatedb nocreaterole nobypassrls');
    await db.exec('grant napum_gateway to napum_gateway_login');
    const before=(await db.query("select pg_has_role('napum_gateway_login','napum_gateway','USAGE') inherited, has_function_privilege('napum_gateway_login','public.secure_workspace(text,jsonb)','EXECUTE') executable")).rows[0];
    assert.equal(before.inherited,false);
    assert.equal(before.executable,false);
    await db.exec('grant napum_gateway to napum_gateway_login with inherit true, set true');
    const after=(await db.query("select pg_has_role('napum_gateway_login','napum_gateway','USAGE') inherited, has_function_privilege('napum_gateway_login','public.secure_workspace(text,jsonb)','EXECUTE') executable, has_table_privilege('napum_gateway_login','public.users','SELECT') raw_users")).rows[0];
    assert.deepEqual(after,{inherited:true,executable:true,raw_users:false});
    // Session authorization (not SET ROLE from a superuser) reproduces the
    // production login. Permission introspection alone missed this path.
    await db.exec('set session authorization napum_gateway_login; set local role napum_gateway');
    await assert.rejects(()=>db.query("select public.secure_workspace('state','{}')"),e=>e.code==='42501' && e.message==='not_authenticated');
    await db.exec('reset session authorization');
    const bootstrap=await readFile('scripts/configure-local-gateway.mjs','utf8');
    assert.match(bootstrap,/grant napum_gateway to napum_gateway_login with inherit true, set true/);
  }finally{await db.close();}
});

test('all existing migrations and legacy security regression suite', async()=>{
  const db=await testDatabase({beforeSecurity:true});
  try { await db.exec(await readFile('supabase/tests/security_assertions.sql','utf8')); }
  finally { await db.close(); }
});

test('development seed creates only supplier and buyer workflows',async()=>{
  const db=await testDatabase();
  try{
    // Supabase owns this Auth table; the local SQL harness stubs only the
    // columns used by the development seed.
    await db.exec(`create table auth.identities(
      provider_id text,user_id uuid,identity_data jsonb,provider text,
      last_sign_in_at timestamptz,created_at timestamptz,updated_at timestamptz
    )`);
    await db.exec("set app.test_password = 'test-only-password'");
    await db.exec(await readFile('supabase/seed.sql','utf8'));
    const companies=(await db.query('select company_type,count(*) count from public.companies group by company_type')).rows;
    assert.deepEqual(companies.sort((a,b)=>a.company_type.localeCompare(b.company_type)),[
      {company_type:'buyer',count:1},
      {company_type:'supplier',count:1},
    ]);
    assert.equal((await db.query('select count(*) count from app.disclosure_grants')).rows[0].count,0);
    assert.equal((await db.query('select count(*) count from app.ledger_events')).rows[0].count,3);
    assert.equal((await db.query('select count(*) count from app.ledger_decisions')).rows[0].count,2);
  }finally{await db.close();}
});

test('optional external business email requires an explicit operator opt-in',async()=>{
  const db=await testDatabase();
  try {
    const config={api_key:'test-key-not-real',from:'Test <noreply@example.test>',base_url:'https://example.test'};
    await db.query("insert into vault.decrypted_secrets(name,decrypted_secret) values('notification_config',$1)",[JSON.stringify(config)]);
    assert.equal((await db.query('select public.notification_delivery_enabled() enabled')).rows[0].enabled,false);
    for(const enabled of [false,'true',true]){
      await db.query("update vault.decrypted_secrets set decrypted_secret=$1 where name='notification_config'",[JSON.stringify({...config,enabled})]);
      assert.equal((await db.query('select public.notification_delivery_enabled() enabled')).rows[0].enabled,enabled===true);
    }
    await db.exec('set role authenticated');
    await assert.rejects(()=>db.exec('select app.notification_config()'));
  }finally{await db.close();}
});

test('platform administrator is MFA-bound, tenant-separated and limited to audited incident response',async()=>{
  const db=await testDatabase();
  const platformAdmin=randomUUID(),pendingPlatformAdmin=randomUUID(),tenantAdmin=randomUUID(),company=randomUUID();
  async function claims(payload,role='authenticated'){
    await db.exec('reset role');
    if (payload.sub && !payload.session_id) {
      // PGlite's clock has millisecond resolution; model a fresh sign-in after
      // the just-completed cutoff, not an identical-timestamp session.
      await new Promise(resolve => setTimeout(resolve, 3));
      payload = { ...payload, session_id: randomUUID() };
      await db.query('insert into auth.sessions(id,user_id) values($1,$2)',[payload.session_id,payload.sub]);
    }
    await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify(payload)]);
    await db.exec(`set role ${role}`);
    if (payload.sub) await db.query('select public.security_session_touch()');
  }
  try{
    await db.query("insert into auth.users(id,email,email_confirmed_at,is_anonymous) values($1,'operator@test.local',now(),false),($2,'invited-operator@test.local',null,false),($3,'tenant@test.local',now(),false)",[platformAdmin,pendingPlatformAdmin,tenantAdmin]);
    await db.query("insert into public.companies(id,name,business_registration_number,representative_name,company_type) values($1,'고객사','8881112222','대표','supplier')",[company]);
    await assert.rejects(()=>db.query("insert into public.companies(id,name,business_registration_number,representative_name,company_type,business_verified_at) values($1,'검토은행','5554446664','은행대표','financial_institution',now())",[randomUUID()]),e=>e.code==='42501');
    await db.query("insert into public.users(id,company_id,name,email,role) values($1,$2,'고객 관리자','tenant@test.local','admin')",[tenantAdmin,company]);
    await db.query(`
      insert into auth.users(id,email,email_confirmed_at,is_anonymous)
      select md5('incident-member-'||number)::uuid,'member-'||number||'@test.local',now(),false
      from generate_series(1,205) number
    `);
    await db.query(`
      insert into public.users(id,company_id,name,email,role)
      select md5('incident-member-'||number)::uuid,$1,'구성원 '||number,
        'member-'||number||'@test.local','staff'
      from generate_series(1,205) number
    `,[company]);

    await claims({role:'service_role'},'service_role');
    const bootstrapped=(await db.query("select public.bootstrap_platform_admin($1,'플랫폼 운영자') value",[platformAdmin])).rows[0].value;
    assert.deepEqual(Object.keys(bootstrapped).sort(),['active','displayName','email','userId']);
    await db.query("select public.bootstrap_platform_admin($1,'초대 대기 운영자')",[pendingPlatformAdmin]);

    await claims({sub:pendingPlatformAdmin,aal:'aal2'});
    assert.equal((await db.query('select public.platform_admin_session() value')).rows[0].value,null);
    await assert.rejects(()=>db.exec('select public.platform_admin_overview()'),e=>e.code==='42501');
    await db.exec('reset role');
    await assert.rejects(()=>db.query("insert into public.users(id,company_id,name,email,role) values($1,$2,'초대 대기','invited-operator@test.local','admin')",[pendingPlatformAdmin,company]),e=>e.code==='42501');
    await db.query('update auth.users set email_confirmed_at=now() where id=$1',[pendingPlatformAdmin]);
    await claims({sub:pendingPlatformAdmin,aal:'aal2'});
    assert.deepEqual(Object.keys((await db.query('select public.platform_admin_session() value')).rows[0].value).sort(),['displayName','email','userId']);

    await claims({sub:tenantAdmin,aal:'aal2'});
    assert.equal((await db.query('select public.platform_admin_session() value')).rows[0].value,null);
    await assert.rejects(()=>db.exec('select public.platform_admin_overview()'),e=>e.code==='42501');
    await assert.rejects(()=>db.exec('select public.platform_admin_console()'),e=>e.code==='42501');
    await assert.rejects(()=>db.query("select public.platform_admin_incident_target('8881112222','SEC-TEST-001')"),e=>e.code==='42501');
    await assert.rejects(()=>db.query('select public.platform_admin_active_incidents()'),e=>e.code==='42501');
    await assert.rejects(()=>db.query("select public.platform_admin_set_company_hold($1,true,'malicious_activity','SEC-TEST-001',true)",[company]),e=>e.code==='42501');
    await assert.rejects(()=>db.query("select public.platform_admin_set_customer_user_active($1,false,'malicious_activity','SEC-TEST-001',true)",[tenantAdmin]),e=>e.code==='42501');
    await assert.rejects(()=>db.query("select app.platform_admin_rate_allowed($1,'platform_console',60,null)",[tenantAdmin]),e=>e.code==='42501');
    await assert.rejects(()=>db.query("select public.platform_admin_review_institution($1,'approve','FORGED')",[company]),e=>e.code==='42501');
    await assert.rejects(()=>db.query('select public.platform_admin_set_active($1,false)',[platformAdmin]),e=>e.code==='42501');
    await assert.rejects(()=>db.query("select public.bootstrap_platform_admin($1,'위조')",[tenantAdmin]),e=>e.code==='42501');

    await claims({sub:platformAdmin,aal:'aal1'});
    await assert.rejects(()=>db.exec('select public.platform_admin_session()'),e=>e.code==='42501');
    await assert.rejects(()=>db.exec('select public.platform_admin_overview()'),e=>e.code==='42501');
    await assert.rejects(()=>db.query("select public.platform_admin_incident_target('8881112222','SEC-TEST-001')"),e=>e.code==='42501');

    await claims({sub:platformAdmin,aal:'aal2'});
    const session=(await db.query('select public.platform_admin_session() value')).rows[0].value;
    assert.deepEqual(Object.keys(session).sort(),['displayName','email','userId']);
    await assert.rejects(()=>db.exec('select public.platform_admin_overview()'),e=>e.code==='42501');

    const consoleView=(await db.query('select public.platform_admin_console() value')).rows[0].value;
    assert.deepEqual(Object.keys(consoleView).sort(),['administrators','hardeningVersion','overview']);
    assert.equal(consoleView.hardeningVersion,60);
    assert.deepEqual(Object.keys(consoleView.overview).sort(),[
      'activeCompanyHoldCount','deniedSecurityEventCount24h','lastSecurityEventAt','platformAdminCount','rateLimitedSecurityEventCount24h',
      'securityChainCheckedCount','securityChainRecentHealthy','securityEventCount24h',
    ]);
    assert.equal(consoleView.overview.activeCompanyHoldCount,0);
    assert.deepEqual((await db.query('select public.platform_admin_active_incidents() value')).rows[0].value,{incidents:[]});
    assert.equal(JSON.stringify(consoleView).includes('고객사'),false);
    assert.equal(JSON.stringify(consoleView).includes('tenant@test.local'),false);
    for(const removed of ['companyCount','activeUserCount','suspendedUserCount','newCompanyCount30d']){
      assert.equal(Object.hasOwn(consoleView.overview,removed),false);
    }

    await assert.rejects(
      ()=>db.query("select public.platform_admin_incident_target('8881112222','bad note with spaces')"),
      e=>e.code==='22023',
    );
    assert.equal((await db.query("select public.platform_admin_incident_target('0000000000','SEC-TEST-001') value")).rows[0].value,null);
    const incidentTarget=(await db.query("select public.platform_admin_incident_target('8881112222','SEC-TEST-001') value")).rows[0].value;
    assert.deepEqual(Object.keys(incidentTarget).sort(),['access','company','memberCount','members','membersTruncated','security']);
    assert.deepEqual(Object.keys(incidentTarget.company).sort(),['businessRegistrationNumber','companyType','id','name','tier']);
    assert.deepEqual(Object.keys(incidentTarget.members[0]).sort(),['active','createdAt','email','name','role','userId']);
    assert.equal(incidentTarget.company.name,'고객사');
    assert.equal(incidentTarget.memberCount,206);
    assert.equal(incidentTarget.members.length,200);
    assert.equal(incidentTarget.membersTruncated,true);
    assert.ok(incidentTarget.members.some(member=>member.email==='tenant@test.local'));
    for(const excluded of ['representative_name','address','industry','amount','unit_price','document_hash']){
      assert.equal(JSON.stringify(incidentTarget).includes(excluded),false);
    }
    await assert.rejects(
      ()=>db.query("select public.platform_admin_set_company_hold($1,true,'identity_verified','SEC-TEST-001',true)",[company]),
      e=>e.code==='22023',
    );
    await assert.rejects(
      ()=>db.query("select public.platform_admin_set_company_hold($1,true,'malicious_activity','SEC-TEST-001',false)",[company]),
      e=>e.code==='22023',
    );
    const companyHold=(await db.query("select public.platform_admin_set_company_hold($1,true,'malicious_activity','SEC-TEST-001',true) value",[company])).rows[0].value;
    assert.deepEqual(Object.keys(companyHold).sort(),['changedAt','companyId','held','incidentReference','reasonCode']);
    assert.equal(companyHold.held,true);
    assert.equal(companyHold.incidentReference,'SEC-TEST-001');
    assert.equal((await db.query("select public.platform_admin_incident_target('8881112222','SEC-TEST-001') value")).rows[0].value.access.held,true);
    assert.equal((await db.query('select public.platform_admin_console() value')).rows[0].value.overview.activeCompanyHoldCount,1);
    const activeIncidents=(await db.query('select public.platform_admin_active_incidents() value')).rows[0].value.incidents;
    assert.equal(activeIncidents.length,1);
    assert.deepEqual(Object.keys(activeIncidents[0]).sort(),[
      'businessRegistrationNumber','changedAt','companyName','incidentReference','reasonCode',
    ]);
    assert.equal(activeIncidents[0].businessRegistrationNumber,'8881112222');
    assert.equal(activeIncidents[0].incidentReference,'SEC-TEST-001');
    await claims({sub:tenantAdmin,aal:'aal2'});
    assert.equal((await db.query('select public.security_session() value')).rows[0].value.suspended,true);
    assert.equal((await db.query('select app.current_company_id() value')).rows[0].value,null);
    await claims({sub:platformAdmin,aal:'aal2'});
    await db.query("select public.platform_admin_set_company_hold($1,false,'threat_contained','SEC-TEST-001',true)",[company]);
    assert.deepEqual((await db.query('select public.platform_admin_active_incidents() value')).rows[0].value,{incidents:[]});
    await claims({sub:tenantAdmin,aal:'aal2'});
    const activeSecuritySession=(await db.query('select public.security_session() value')).rows[0].value;
    assert.deepEqual(activeSecuritySession,{provisioned:true,suspended:false,sessionRevoked:false});
    assert.equal((await db.query('select app.current_company_id() value')).rows[0].value,company);

    await claims({sub:platformAdmin,aal:'aal2'});
    await db.query("select public.platform_admin_set_customer_user_active($1,false,'suspected_account_takeover','SEC-TEST-002',true)",[tenantAdmin]);
    await db.query("select public.platform_admin_set_company_hold($1,true,'suspected_account_takeover','SEC-TEST-002',true)",[company]);
    await db.query("select public.platform_admin_set_company_hold($1,false,'identity_verified','SEC-TEST-002',true)",[company]);
    await claims({sub:tenantAdmin,aal:'aal2'});
    assert.equal((await db.query('select public.security_session() value')).rows[0].value.suspended,true);
    assert.equal((await db.query('select app.current_company_id() value')).rows[0].value,null);
    await claims({sub:platformAdmin,aal:'aal2'});
    const userRestore=(await db.query("select public.platform_admin_set_customer_user_active($1,true,'identity_verified','SEC-TEST-002',true) value",[tenantAdmin])).rows[0].value;
    assert.deepEqual(Object.keys(userRestore).sort(),['active','changedAt','companyId','incidentReference','reasonCode','userId']);
    assert.equal(userRestore.active,true);
    await claims({sub:tenantAdmin,aal:'aal2'});
    assert.equal((await db.query('select public.security_session() value')).rows[0].value.suspended,false);
    await claims({sub:platformAdmin,aal:'aal2'});

    let mutationLimited=false;
    for(let attempt=0;attempt<10;attempt++){
      const active=attempt%2===1;
      const value=(await db.query(
        "select public.platform_admin_set_customer_user_active($1,$2,$3,'SEC-RATE-001',true) value",
        [tenantAdmin,active,active?'identity_verified':'malicious_activity'],
      )).rows[0].value;
      if(value.error==='RATE_LIMITED'){mutationLimited=true;break;}
      assert.equal(value.active,active);
    }
    assert.equal(mutationLimited,true);

    let lookupLimited=false;
    for(let attempt=0;attempt<35;attempt++){
      const value=(await db.query(
        "select public.platform_admin_incident_target('0000000000','SEC-RATE-002') value",
      )).rows[0].value;
      if(value?.error==='RATE_LIMITED'){lookupLimited=true;break;}
      assert.equal(value,null);
    }
    assert.equal(lookupLimited,true);

    await assert.rejects(()=>db.query("select public.platform_admin_review_institution($1,'approve','BANK-REVIEW-001')",[company]),e=>e.code==='42501');

    await assert.rejects(()=>db.query('select public.platform_admin_set_active($1,false)',[platformAdmin]),e=>e.code==='42501');
    await db.query('select public.platform_admin_set_active($1,false)',[pendingPlatformAdmin]);
    await claims({sub:pendingPlatformAdmin,aal:'aal2'});
    assert.equal((await db.query('select public.platform_admin_session() value')).rows[0].value,null);
    await claims({sub:platformAdmin,aal:'aal2'});
    await db.query('select public.platform_admin_set_active($1,true)',[pendingPlatformAdmin]);
    for(const table of ['public.users','public.companies','app.platform_admins','app.security_events','app.company_security_hold_events','auth.users']){
      await assert.rejects(()=>db.exec(`select * from ${table}`),e=>e.code==='42501');
    }

    await db.exec('reset role');
    await assert.rejects(()=>db.query("insert into public.users(id,company_id,name,email,role) values($1,$2,'충돌','operator@test.local','admin')",[platformAdmin,company]),e=>e.code==='42501');
    assert.ok((await db.query("select count(*) count from app.security_events where action='platform.security_console_read'")).rows[0].count>0);
    assert.ok((await db.query("select count(*) count from app.security_events where action='platform.admin_access_changed'")).rows[0].count>0);
    assert.ok((await db.query("select count(*) count from app.security_events where action='platform.incident_target_read'")).rows[0].count>0);
    assert.ok((await db.query("select count(*) count from app.security_events where action='platform.company_access_suspended'")).rows[0].count>0);
    assert.ok((await db.query("select count(*) count from app.security_events where action='platform.company_access_restored'")).rows[0].count>0);
    assert.ok((await db.query("select count(*) count from app.security_events where action='platform.customer_user_suspended'")).rows[0].count>0);
    assert.equal((await db.query("select count(*) count from app.security_events where action='platform.request_rate_limited'")).rows[0].count,2);
    await assert.rejects(()=>db.query('update app.company_security_hold_events set action=\'released\''),e=>e.code==='42501');
  }finally{await db.close();}
});

test('local-only security boundary keeps company workflows and retires bank connections', async()=>{
  const db=await testDatabase();
  const supplier=randomUUID(),buyer=randomUUID(),legacyBank=randomUUID(),outsider=randomUUID(),staff=randomUUID();
  const cs=randomUUID(),cb=randomUUID(),cf=randomUUID(),co=randomUUID();
  async function login(id,aal='aal2'){
    await db.exec('reset role');
    const session_id=randomUUID();
    await db.query('insert into auth.sessions(id,user_id) values($1,$2)',[session_id,id]);
    await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:id,aal,session_id})]);
    await db.exec('set role authenticated');
    await db.query('select public.security_session_touch()');
  }
  async function rpc(op,payload={}){await db.exec('reset role; set role napum_gateway');try{return (await db.query('select public.secure_workspace($1,$2) value',[op,JSON.stringify(payload)])).rows[0].value;}finally{await db.exec('reset role; set role authenticated');}}
  async function blocked(op,payload){try {const value=await rpc(op,payload);assert.ok(value.error,`Expected ${op} to be denied`);}catch(e){if(e.code)return;throw e;}}
  try {
    for(const [user,company,number,type] of [[supplier,cs,'8881112222','supplier'],[buyer,cb,'9992223331','buyer'],[outsider,co,'6667778881','supplier']]){
      await db.query('insert into auth.users(id,email) values($1,$2)',[user,`${user}@test.local`]);
      await db.query("insert into public.companies(id,name,business_registration_number,representative_name,company_type,business_verified_at) values($1,'테스트',$2,'대표',$3,now())",[company,number,type]);
      await db.query("insert into public.users(id,company_id,name,email,role) values($1,$2,'관리자',$3,'admin')",[user,company,`${user}@test.local`]);
    }
    await assert.rejects(()=>db.query("insert into public.companies(id,name,business_registration_number,representative_name,company_type) values($1,'신규은행','5554446664','대표','financial_institution')",[cf]),e=>e.code==='42501');
    await db.exec('alter table public.companies disable trigger companies_reject_financial_institution_signup');
    await db.query('insert into auth.users(id,email) values($1,$2)',[legacyBank,`${legacyBank}@test.local`]);
    await db.query("insert into public.companies(id,name,business_registration_number,representative_name,company_type) values($1,'기존은행','5554446664','대표','financial_institution')",[cf]);
    await db.query("insert into public.users(id,company_id,name,email,role) values($1,$2,'관리자',$3,'admin')",[legacyBank,cf,`${legacyBank}@test.local`]);
    await db.exec('alter table public.companies enable trigger companies_reject_financial_institution_signup');
    await db.query("insert into auth.users(id,email) values($1,'staff@test.local')",[staff]);
    await db.query("insert into public.users(id,company_id,name,email,role) values($1,$2,'직원','staff@test.local','staff')",[staff,cs]);

    await login(legacyBank);assert.equal((await rpc('state')).error,'FEATURE_RETIRED');
    for(const operation of ['grant','revoke','read_grant','export_grant'])assert.equal((await rpc(operation)).error,'FEATURE_RETIRED');
    await login(supplier,'aal1');await blocked('state');
    assert.equal((await db.query('select app.current_company_id() c')).rows[0].c,null);
    await login(supplier);
    for(const table of ['users','companies','items','partners','inventory_transactions','data_hashes','access_requests','tax_invoices','evidence_transfers'])await assert.rejects(()=>db.exec(`select * from public.${table}`));
    await assert.rejects(()=>db.exec('select * from app.ledger_events'));
    await assert.rejects(()=>db.exec("insert into public.audit_logs(action,target_resource) values('data.transmitted','forged')"));
    await assert.rejects(()=>db.exec("select app.security_log('fake')"));
    await assert.rejects(()=>db.exec('select public.get_evidence_inbox()'));
    await assert.rejects(()=>db.exec('select public.get_approved_evidence(gen_random_uuid())'));

    const id=randomUUID();
    const record={id,buyerNumber:'9992223331',amount:'123456789012345.6789',deliveredOn:'2026-09-20',dueOn:'2026-10-20',previousId:null,reasonCode:'initial',documentHash:'a'.repeat(64),evidenceHashes:['b'.repeat(64)]};
    await blocked('record',{...record,unitPrice:'secret'});
    await blocked('record',{...record,evidenceHashes:['invalid']});
    const event=await rpc('record',record);
    assert.equal(event.amount,record.amount);
    assert.deepEqual(await rpc('record',record),event);
    await blocked('record',{...record,amount:'1'});
    await blocked('decide',{eventId:id,decision:'confirmed',reasonCode:'accepted'});
    await login(outsider);assert.equal((await rpc('state')).events.length,0);
    await blocked('decide',{eventId:id,decision:'confirmed',reasonCode:'accepted'});
    await login(buyer);await rpc('decide',{eventId:id,decision:'confirmed',reasonCode:'accepted'});
    await blocked('decide',{eventId:id,decision:'disputed',reasonCode:'amount'});
    await login(supplier);
    for(const operation of ['grant','revoke','read_grant','export_grant'])assert.equal((await rpc(operation)).error,'FEATURE_RETIRED');

    const correction={...record,id:randomUUID(),previousId:id,reasonCode:'correction',amount:'10.0000'};
    await rpc('record',correction);
    await blocked('record',{...correction,id:randomUUID()});
    await login(buyer);await rpc('decide',{eventId:correction.id,decision:'confirmed',reasonCode:'accepted'});
    await login(supplier);
    const state=await rpc('state');
    assert.equal(state.decisions.some(decision=>decision.event_id===correction.id&&decision.decision==='confirmed'),true);
    assert.equal(Object.hasOwn(state,'grants'),false);

    await rpc('member_access',{userId:staff,role:'staff',active:false});
    await login(staff);await blocked('state');assert.equal((await db.query('select app.current_company_id() c')).rows[0].c,null);
    await login(supplier);
    await blocked('member_access',{userId:supplier,role:'staff',active:false});
    await blocked('member_access',{userId:outsider,role:'admin',active:false});
    const legacy=await rpc('legacy_export');assert.equal(legacy.payload.companyId,cs);
    await blocked('legacy_receipt',{exportId:legacy.exportId,payloadHash:'bad',backupHash:'a'.repeat(64)});
    await rpc('legacy_receipt',{exportId:legacy.exportId,payloadHash:legacy.payloadHash,backupHash:'a'.repeat(64)});
    await db.exec('reset role');
    await assert.rejects(()=>db.query('update app.ledger_events set amount=1 where id=$1',[id]));
    await assert.rejects(()=>db.exec('truncate app.security_events'));
    await login(supplier);
    let throttled=false;for(let i=0;i<125;i++){if((await rpc('state')).error==='RATE_LIMITED'){throttled=true;break;}}
    assert.equal(throttled,true);
    await db.exec('reset role');
    const logs=(await db.query('select * from app.security_events order by id')).rows;
    assert.ok(logs.some(log=>log.action==='member.access_changed'));
    assert.equal(logs[0].previous_hash,'0'.repeat(64));
    for(let i=1;i<logs.length;i++)assert.equal(logs[i].previous_hash,logs[i-1].event_hash);
    for(const log of logs)assert.equal(createHash('sha256').update(log.previous_hash+log.canonical_body).digest('hex'),log.event_hash);
    assert.ok(logs.some(log=>log.action==='request.denied'));
  } finally {await db.close();}
});

test('legacy cleanup requires a current backup and preserves minimum historical lineage',async()=>{
  const db=await testDatabase({beforeSecurity:true});
  const user=randomUUID(),company=randomUUID(),buyer=randomUUID(),item=randomUUID(),partner=randomUUID(),transaction=randomUUID();
  try{
    await db.query("insert into auth.users(id,email) values($1,'migration@test.local')",[user]);
    await db.query("insert into public.companies(id,name,business_registration_number,representative_name,company_type) values($1,'Migration','8881112222','대표','supplier'),($2,'Buyer','9992223331','대표','buyer')",[company,buyer]);
    await db.query("insert into public.users(id,company_id,name,email,role) values($1,$2,'관리자','migration@test.local','admin')",[user,company]);
    await db.query("insert into public.items(id,company_id,item_code,name,unit,item_type) values($1,$2,'PRIVATE-CODE','PRIVATE-NAME','EA','finished_goods')",[item,company]);
    await db.query("insert into public.partners(id,company_id,name,partner_type,business_registration_number,partner_company_id) values($1,$2,'PRIVATE-CUSTOMER','customer','9992223331',$3)",[partner,company,buyer]);
    await db.query("insert into public.inventory_transactions(id,company_id,item_id,partner_id,transaction_type,quantity,unit_price,transaction_date,created_by) values($1,$2,$3,$4,'outbound',2,17.3519,'2026-09-20',$5)",[transaction,company,item,partner,user]);
    const {readdir}=await import('node:fs/promises');
    for(const file of (await readdir('supabase/migrations')).filter(f=>f.endsWith('.sql')&&f>='0044').sort())await db.exec(await readFile('supabase/migrations/'+file,'utf8'));
    async function login(){
      await db.exec('reset role');
      const session_id=randomUUID();
      await db.query('insert into auth.sessions(id,user_id) values($1,$2)',[session_id,user]);
      await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:user,aal:'aal2',session_id})]);
      await db.exec('set role authenticated');
      await db.query('select public.security_session_touch()');
    }
    async function rpc(op,payload={}){await db.exec('reset role; set role napum_gateway');try{return(await db.query('select public.secure_workspace($1,$2) value',[op,JSON.stringify(payload)])).rows[0].value;}finally{await db.exec('reset role; set role authenticated');}}
    async function receipt(){await login();const out=await rpc('legacy_export');assert.equal(out.payload.transactions[0].unit_price,'17.3519');await rpc('legacy_receipt',{exportId:out.exportId,payloadHash:out.payloadHash,backupHash:'e'.repeat(64)});await db.exec('reset role');}
    await receipt();
    const purge=await readFile('supabase/operations/purge_legacy_after_verified_backup.sql','utf8');
    await assert.rejects(()=>db.exec(purge));await db.exec('rollback');
    await db.exec("select set_config('app.legacy_purge_ticket','SEC-TEST-001',false),set_config('app.legacy_restore_verified','yes',false)");
    // An old receipt must not authorize deletion after any source row changes.
    await db.query("update public.items set name='CHANGED-PRIVATE' where id=$1",[item]);
    await assert.rejects(()=>db.exec(purge));await db.exec('rollback');
    await receipt();
    await db.exec("insert into storage.objects(bucket_id,name) values('evidence','legacy/object.enc')");
    await assert.rejects(()=>db.exec(purge));await db.exec('rollback');
    await db.exec("delete from storage.objects where bucket_id='evidence'");
    await db.exec(purge);
    assert.equal((await db.query("select to_regclass('public.items') value")).rows[0].value,null);
    const lineage=(await db.query('select * from app.legacy_lineage')).rows[0];
    assert.equal(lineage.id,transaction);assert.equal(lineage.amount,'34.7038');
    for(const privateField of ['quantity','unit_price','item_id','name','contact_email'])assert.ok(!(privateField in lineage));
    await login();assert.ok(!(await rpc('state')).error);
    await assert.rejects(()=>db.exec('select * from app.legacy_lineage'));
    // Profile and unrelated Auth/member tables still work after the old FK graph is removed.
    assert.equal((await db.query('select public.security_profile() value')).rows[0].value.id,user);
    await db.exec('reset role');
    const newcomer=randomUUID();
    await db.query("insert into auth.users(id,email,email_confirmed_at) values($1,'newcomer@test.local',now())",[newcomer]);
    const expires=(await db.query("select now()+interval '10 minutes' value")).rows[0].value;
    const token=(await db.query("select app.business_verification_token('7778899990','2020-01-01','대표',$1,$2) value",[newcomer,expires])).rows[0].value;
    const newcomerSession=randomUUID();
    await db.query('insert into auth.sessions(id,user_id) values($1,$2)',[newcomerSession,newcomer]);
    await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:newcomer,aal:'aal2',session_id:newcomerSession})]);
    await db.exec('set role authenticated');
    await db.query('select public.security_session_touch()');
    const created=(await db.query(`select (public.bootstrap_company_and_owner('7778899990','신규기업','대표','supplier','새 관리자',
      '2020-01-01',$1,$2)).id id`,[token,expires])).rows[0];
    assert.ok(created.id);
    assert.equal((await db.query('select public.security_profile() value')).rows[0].value.companies.id,created.id);
  }finally{await db.close();}
});

test('invitations preserve tenant/admin isolation and require MFA plus verified email',async()=>{
  const db=await testDatabase();
  const admin=randomUUID(),staff=randomUUID(),outsider=randomUUID(),invitee=randomUUID(),unverified=randomUUID();
  const company=randomUUID(),otherCompany=randomUUID();
  async function login(id,aal='aal2'){
    await db.exec('reset role');
    const session_id=randomUUID();
    await db.query('insert into auth.sessions(id,user_id) values($1,$2)',[session_id,id]);
    await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:id,aal,session_id})]);
    await db.exec('set role authenticated');
    await db.query('select public.security_session_touch()');
  }
  try{
    for(const id of [admin,staff,outsider,invitee,unverified])await db.query(
      'insert into auth.users(id,email,email_confirmed_at) values($1,$2,$3)',[id,`${id}@test.local`,id===unverified?null:new Date()]);
    await db.query(`insert into public.companies(id,name,business_registration_number,representative_name,company_type)
      values($1,'기업A','8881112222','대표','supplier'),($2,'기업B','9992223331','대표','buyer')`,[company,otherCompany]);
    for(const [id,c,role] of [[admin,company,'admin'],[staff,company,'staff'],[outsider,otherCompany,'admin']])
      await db.query("insert into public.users(id,company_id,name,email,role) values($1,$2,'구성원',$3,$4)",[id,c,`${id}@test.local`,role]);
    await login(admin);
    const invitation=(await db.query('select (public.invite_user($1)).id id',[`${invitee}@test.local`])).rows[0].id;
    const unverifiedInvitation=(await db.query('select (public.invite_user($1)).id id',[`${unverified}@test.local`])).rows[0].id;
    for(const id of [staff,outsider]){
      await login(id);
      await assert.rejects(()=>db.query('select public.revoke_invitation($1)',[invitation]));
      await assert.rejects(()=>db.query("select public.accept_invitation($1,'위조')",[invitation]));
    }
    await login(staff);await assert.rejects(()=>db.query("select public.invite_user('test@test.local')"));
    await login(invitee,'aal1');
    await assert.rejects(()=>db.exec('select * from public.get_my_invitations()'));
    await assert.rejects(()=>db.query("select public.accept_invitation($1,'직원')",[invitation]));
    await login(unverified);
    await assert.rejects(()=>db.query("select public.accept_invitation($1,'미인증')",[unverifiedInvitation]));
    await login(invitee);
    assert.equal((await db.query('select * from public.get_my_invitations()')).rows[0].invitation_id,invitation);
    assert.equal((await db.query("select (public.accept_invitation($1,'직원')).company_id company",[invitation])).rows[0].company,company);
    await login(admin);
    await assert.rejects(()=>db.query('select public.revoke_invitation($1)',[invitation]));
    await db.query('select public.revoke_invitation($1)',[unverifiedInvitation]);
    await db.exec('reset role');
    assert.ok((await db.query('select revoked_at from public.user_invitations where id=$1',[unverifiedInvitation])).rows[0].revoked_at);
  }finally{await db.close();}
});

test('보낸 초대 목록: 같은 회사의 활성 관리자만, 다른 회사·담당자·끝난 세션은 막는다',async()=>{
  const db=await testDatabase();
  const admin=randomUUID(),staff=randomUUID(),otherAdmin=randomUUID(),company=randomUUID(),other=randomUUID();
  const adminSession=randomUUID(),staffSession=randomUUID();
  async function as(user,session){
    await db.exec('reset role');
    await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:user,aal:'aal2',session_id:session})]);
    await db.exec('set role authenticated');
  }
  try{
    await db.query("insert into auth.users(id,email,email_confirmed_at,is_anonymous) values($1,'admin@test.local',now(),false),($2,'staff@test.local',now(),false),($3,'other@test.local',now(),false)",[admin,staff,otherAdmin]);
    await db.query("insert into public.companies(id,name,business_registration_number,representative_name,company_type) values($1,'고객사','8881112222','대표','supplier'),($2,'다른 회사','9992223331','대표','buyer')",[company,other]);
    await db.query("insert into public.users(id,company_id,name,email,role) values($1,$2,'관리자','admin@test.local','admin'),($3,$2,'담당자','staff@test.local','staff'),($4,$5,'남','other@test.local','admin')",[admin,company,staff,otherAdmin,other]);
    await db.query("insert into public.user_invitations(company_id,email,role,invited_by,created_at,expires_at) values($1,'new@test.local','staff',$2,now()-interval '1 hour',now()+interval '6 days'),($1,'late@test.local','staff',$2,now()-interval '8 days',now()-interval '1 day'),($3,'theirs@test.local','staff',$4,now(),now()+interval '7 days')",[company,admin,other,otherAdmin]);
    // 처리된 지난 초대는 guard 트리거가 직접 기록을 막으므로, 시험 자료를 넣는 동안에만 트리거를 끈다.
    await db.exec("set session_replication_role = replica");
    await db.query("insert into public.user_invitations(company_id,email,role,invited_by,created_at,revoked_at) values($1,'gone@test.local','admin',$2,now()-interval '3 days',now()-interval '2 days'),($1,'old@test.local','admin',$2,now()-interval '41 days',now()-interval '40 days')",[company,admin]);
    await db.exec("set session_replication_role = origin");
    await db.query('insert into auth.sessions(id,user_id) values($1,$2),($3,$4)',[adminSession,admin,staffSession,staff]);

    await as(admin,adminSession);await db.query('select public.security_session_touch()');
    const rows=(await db.query('select email,status from public.list_company_invitations() order by email')).rows;
    assert.deepEqual(rows,[{email:'gone@test.local',status:'revoked'},{email:'late@test.local',status:'expired'},{email:'new@test.local',status:'pending'}],
      '다른 회사 초대와 30일 지난 처리 이력은 보이지 않는다');
    // 표에서 바로 취소: 기존 revoke_invitation 을 그대로 쓴다.
    const pending=(await db.query("select id from public.list_company_invitations() where email='new@test.local'")).rows[0].id;
    await db.query('select public.revoke_invitation($1)',[pending]);
    assert.equal((await db.query("select status from public.list_company_invitations() where email='new@test.local'")).rows[0].status,'revoked');

    await as(staff,staffSession);await db.query('select public.security_session_touch()');
    await assert.rejects(()=>db.query('select * from public.list_company_invitations()'),e=>e.code==='42501','담당자는 볼 수 없다');
    await as(admin,randomUUID());
    await assert.rejects(()=>db.query('select * from public.list_company_invitations()'),e=>e.code==='42501','끝난(없는) 세션은 볼 수 없다');
    for(const role of ['anon','napum_gateway']){
      await db.exec(`reset role; set role ${role}`);
      await assert.rejects(()=>db.query('select * from public.list_company_invitations()'),e=>e.code==='42501');
    }
  }finally{await db.close();}
});

test('이전 거래 보기(history)는 커서 앞 거래를 500건씩, 자사 거래만 돌려주고 CSV 내려받기는 감사 기록에 남는다',async()=>{
  const db=await testDatabase();
  const supplier=randomUUID(),buyer=randomUUID(),outsider=randomUUID(),cs=randomUUID(),cb=randomUUID(),co=randomUUID();
  async function login(id){
    await db.exec('reset role');
    const session_id=randomUUID();
    await db.query('insert into auth.sessions(id,user_id) values($1,$2)',[session_id,id]);
    await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:id,aal:'aal2',session_id})]);
    await db.exec('set role authenticated');
    await db.query('select public.security_session_touch()');
  }
  async function rpc(op,payload={}){await db.exec('reset role; set role napum_gateway');try{return (await db.query('select public.secure_workspace($1,$2) value',[op,JSON.stringify(payload)])).rows[0].value;}finally{await db.exec('reset role; set role authenticated');}}
  try{
    for(const [user,company,number,type] of [[supplier,cs,'8881112222','supplier'],[buyer,cb,'9992223331','buyer'],[outsider,co,'6667778881','supplier']]){
      await db.query('insert into auth.users(id,email) values($1,$2)',[user,`${user}@test.local`]);
      await db.query("insert into public.companies(id,name,business_registration_number,representative_name,company_type,business_verified_at) values($1,'테스트',$2,'대표',$3,now())",[company,number,type]);
      await db.query("insert into public.users(id,company_id,name,email,role) values($1,$2,'관리자',$3,'admin')",[user,company,`${user}@test.local`]);
    }
    // 1,203건(공급사→구매사)과 다른 회사 거래 3건. 시각을 1초씩 달리해 순서를 고정한다.
    await db.query(`insert into app.ledger_events(id,supplier_id,buyer_id,supplier_number,buyer_number,amount,delivered_on,due_on,reason_code,document_hash,created_by,created_at,event_hash)
      select gen_random_uuid(),$1,$2,'8881112222','9992223331',g,'2026-01-01','2026-02-01','initial',repeat('a',64),$3,timestamptz '2026-01-01'+g*interval '1 second',repeat('b',64) from generate_series(1,1203) g`,[cs,cb,supplier]);
    await db.query(`insert into app.ledger_events(id,supplier_id,buyer_id,supplier_number,buyer_number,amount,delivered_on,due_on,reason_code,document_hash,created_by,created_at,event_hash)
      select gen_random_uuid(),$1,$2,'6667778881','9992223331',1,'2026-01-01','2026-02-01','initial',repeat('a',64),$3,timestamptz '2025-01-01'+g*interval '1 second',repeat('b',64) from generate_series(1,3) g`,[co,cb,outsider]);

    await login(supplier);
    const state=await rpc('state');
    assert.equal(state.events.length,1000);assert.equal(state.truncated,true);
    let oldest=state.events.at(-1);const seen=new Set(state.events.map(event=>event.id));
    const first=await rpc('history',{beforeAt:oldest.created_at,beforeId:oldest.id});
    assert.equal(first.events.length,203);assert.equal(first.truncated,false);
    assert.ok(first.events.every(event=>event.supplier_id===cs&&!seen.has(event.id)),'자사 거래만, 이미 본 거래는 다시 오지 않는다');
    assert.ok(first.events.every((event,index,list)=>index===0||Date.parse(list[index-1].created_at)>=Date.parse(event.created_at)),'최근 것부터');
    oldest=first.events.at(-1);
    assert.deepEqual((await rpc('history',{beforeAt:oldest.created_at,beforeId:oldest.id})).events,[]);

    // 구매사는 같은 거래를 받은 쪽으로 보고, 다른 공급사 거래 3건까지 1,206건 중 오래된 것을 500건씩 받는다.
    await login(buyer);
    const buyerState=await rpc('state');
    const page=await rpc('history',{beforeAt:buyerState.events.at(-1).created_at,beforeId:buyerState.events.at(-1).id});
    assert.equal(page.events.length,206);assert.equal(page.truncated,false);
    await login(supplier);
    const big=await rpc('history',{beforeAt:'2099-01-01T00:00:00Z',beforeId:randomUUID()});
    assert.equal(big.events.length,500);assert.equal(big.truncated,true);

    for(const payload of [{},{beforeAt:'2026-01-01T00:00:00Z'},{beforeAt:'not a date',beforeId:randomUUID()},{beforeAt:'2026-01-01T00:00:00Z',beforeId:'x'},{beforeAt:1,beforeId:randomUUID()},{beforeAt:'2026-01-01T00:00:00Z',beforeId:randomUUID(),extra:1}]){
      await assert.rejects(()=>rpc('history',payload),e=>e.code==='22023',JSON.stringify(payload));
    }

    // CSV 내려받기는 기기 보고로 기록되고, 다른 기기 보고·잘못된 행위는 예전 규칙 그대로다.
    assert.deepEqual(await rpc('client_event',{action:'deliveries.exported'}),{ok:true});
    assert.deepEqual(await rpc('client_event',{action:'vault.backup'}),{ok:true});
    await assert.rejects(()=>rpc('client_event',{action:'deliveries.exported',extra:1}),e=>e.code==='22023');
    // 예전 경로(secure_workspace_legacy)는 잘못된 행위를 오류 응답으로 돌려준다(기록하지 않는다).
    assert.ok((await rpc('client_event',{action:'something.else'})).error);
    await db.exec('reset role');
    const logged=(await db.query("select metadata->>'action' action from app.security_events where action='client.reported' order by id")).rows.map(row=>row.action);
    assert.deepEqual(logged,['deliveries.exported','vault.backup']);
    assert.ok((await db.query("select count(*)::int count from app.security_events where action='workspace.read' and metadata->>'page'='history'")).rows[0].count>=4);

    // 세션이 없으면 history 도 막힌다.
    await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:supplier,aal:'aal2',session_id:randomUUID()})]);
    await db.exec('set role authenticated');
    await assert.rejects(()=>rpc('history',{beforeAt:'2099-01-01T00:00:00Z',beforeId:randomUUID()}),e=>e.code==='42501');
  }finally{await db.close();}
});
