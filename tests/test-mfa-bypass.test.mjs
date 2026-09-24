import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { testDatabase } from './helpers/database.mjs';

test('test-only AAL1 reaches tenant and administrator data only with the test issuer', async () => {
  const db = await testDatabase();
  const tenant = randomUUID();
  const operator = randomUUID();
  const company = randomUUID();
  const testIssuer = 'https://mjawogjncaxksgjrxput.supabase.co/auth/v1';
  const sessions = new Map();
  async function claims(user, aal, issuer = testIssuer) {
    await db.exec('reset role');
    if (!sessions.has(user)) {
      const session = randomUUID();
      await db.query('insert into auth.sessions(id,user_id) values($1,$2)', [session, user]);
      sessions.set(user, session);
    }
    await db.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({ sub: user, aal, iss: issuer, session_id: sessions.get(user) })]);
    await db.exec('set role authenticated');
    await db.query('select public.security_session_touch()');
  }
  try {
    await db.query("insert into auth.users(id,email,email_confirmed_at,is_anonymous) values($1,'tenant@test.local',now(),false),($2,'operator@test.local',now(),false)", [tenant, operator]);
    await db.query("insert into public.companies(id,name,business_registration_number,representative_name,company_type,business_verified_at) values($1,'테스트 회사','8881112222','대표','supplier',now())", [company]);
    await db.query("insert into public.users(id,company_id,name,email,role) values($1,$2,'담당자','tenant@test.local','admin')", [tenant, company]);
    await db.query("insert into app.platform_admins(user_id,display_name) values($1,'운영자')", [operator]);
    await claims(tenant, 'aal1');
    assert.equal((await db.query('select app.current_company_id() value')).rows[0].value, null);
    await assert.rejects(() => db.query('select public.security_profile()'), e => e.code === '42501');

    await db.exec('reset role');
    await db.exec(await readFile('supabase/test-only/enable_mfa_bypass.sql', 'utf8'));
    await claims(tenant, 'aal1');
    assert.equal((await db.query('select app.current_company_id() value')).rows[0].value, company);
    assert.equal((await db.query('select public.security_profile() value')).rows[0].value.id, tenant);

    await claims(tenant, 'aal1', 'https://PROD_PROJECT_REF_REDACTED.supabase.co/auth/v1');
    assert.equal((await db.query('select app.current_company_id() value')).rows[0].value, null);
    await assert.rejects(() => db.query('select public.security_profile()'), e => e.code === '42501');

    await claims(operator, 'aal1');
    assert.equal((await db.query('select app.current_company_id() value')).rows[0].value, null);
    assert.equal((await db.query('select public.platform_admin_session() value')).rows[0].value.userId, operator);
    assert.equal((await db.query('select public.platform_admin_console() value')).rows[0].value.hardeningVersion, 60);
    const hold = (await db.query("select public.platform_admin_set_company_hold($1,true,'malicious_activity','SEC-LOCAL-001',true) value", [company])).rows[0].value;
    assert.equal(hold.held, true);
    assert.equal((await db.query('select public.platform_admin_active_incidents() value')).rows[0].value.incidents.length, 1);
    await db.query("select public.platform_admin_set_company_hold($1,false,'threat_contained','SEC-LOCAL-001',true)", [company]);

    await claims(operator, 'aal1', 'https://PROD_PROJECT_REF_REDACTED.supabase.co/auth/v1');
    await assert.rejects(() => db.query('select public.platform_admin_session()'), e => e.code === '42501');
    await assert.rejects(() => db.query('select public.platform_admin_console()'), e => e.code === '42501');

    await claims(operator, 'aal2');
    assert.equal((await db.query('select public.platform_admin_session() value')).rows[0].value.userId, operator);
  } finally {
    await db.close();
  }
});
