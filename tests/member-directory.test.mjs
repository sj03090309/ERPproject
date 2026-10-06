import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { testDatabase } from './helpers/database.mjs';

test('회원 목록은 가린 값만, 원문은 사유·번호를 남긴 한 명씩(하루 50명 상한), 계정 복구는 서비스 역할만 기록한다', async () => {
  const db = await testDatabase();
  const operator = randomUUID(), alice = randomUUID(), bob = randomUUID(), supplier = randomUUID(), buyer = randomUUID();
  async function as(user, aal = 'aal2') {
    await db.exec('reset role');
    const session = randomUUID();
    await db.query('insert into auth.sessions(id,user_id) values($1,$2)', [session, user]);
    await db.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({ sub: user, aal, session_id: session })]);
    await db.exec('set role authenticated');
    await db.query('select public.security_session_touch()');
  }
  const value = async (sql, params) => (await db.query(`${sql} value`, params)).rows[0].value;
  try {
    await db.query("insert into auth.users(id,email,email_confirmed_at,is_anonymous) values($1,'operator@test.local',now(),false),($2,'alice.kim@hanbit.co.kr',now(),false),($3,'bob@daesung.com',now(),false)", [operator, alice, bob]);
    await db.query("insert into public.companies(id,name,business_registration_number,representative_name,company_type) values($1,'(주)한빛정밀','8881112222','대표','supplier'),($2,'대성모빌리티','9992223331','대표','buyer')", [supplier, buyer]);
    await db.query("insert into public.users(id,company_id,name,email,role) values($1,$2,'김민수','alice.kim@hanbit.co.kr','admin'),($3,$4,'박서준','bob@daesung.com','staff')", [alice, supplier, bob, buyer]);
    await db.query("insert into app.platform_admins(user_id,display_name) values($1,'운영자')", [operator]);
    await db.query("insert into auth.mfa_factors(user_id,status) values($1,'verified'),($2,'unverified')", [alice, bob]);

    await as(alice);
    await assert.rejects(() => db.query("select public.platform_admin_member_directory(null,null,0)"), (e) => e.code === '42501');
    await assert.rejects(() => db.query("select public.platform_admin_reveal_member($1,'customer_support','CS-1001',true)", [bob]), (e) => e.code === '42501');
    await assert.rejects(() => db.query("select public.platform_ops_account_recovery($1,'CS-1001',1,false,true)", [bob]), (e) => e.code === '42501');
    await as(operator, 'aal1');
    await assert.rejects(() => db.query("select public.platform_admin_member_directory(null,null,0)"), (e) => e.code === '42501');

    await as(operator);
    const directory = await value("select public.platform_admin_member_directory(null,null,0)");
    assert.equal(directory.total, 2);
    assert.deepEqual(Object.keys(directory.members[0]).sort(), ['active', 'companyHeld', 'companyKey', 'companyName', 'companyType', 'companyVerified', 'createdAt', 'email', 'lastActiveDay', 'mfaEnrolled', 'name', 'role', 'userKey']);
    const masked = Object.fromEntries(directory.members.map((row) => [row.userKey, row]));
    assert.equal(masked[alice].email, 'a******@h*****.co.kr');
    assert.equal(masked[alice].name, '김**');
    assert.equal(masked[alice].companyName, '(주)한***');
    assert.equal(masked[alice].mfaEnrolled, true);
    assert.equal(masked[bob].mfaEnrolled, false);
    assert.equal(masked[bob].email, 'b**@d******.com');
    for (const secret of ['alice.kim', 'hanbit', '김민수', '한빛정밀', '8881112222', '박서준', 'daesung', '대성모빌리티', '9992223331']) {
      assert.equal(JSON.stringify(directory).includes(secret), false, `directory leaked ${secret}`);
    }
    assert.deepEqual((await value("select public.platform_admin_member_directory('buyer',null,0)")).members.map((row) => row.userKey), [bob]);
    assert.deepEqual((await value("select public.platform_admin_member_directory(null,'no_mfa',0)")).members.map((row) => row.userKey), [bob]);
    await assert.rejects(() => db.query("select public.platform_admin_member_directory('bank',null,0)"), (e) => e.code === '22023');
    await assert.rejects(() => db.query("select public.platform_admin_member_directory(null,null,-1)"), (e) => e.code === '22023');

    for (const bad of [
      [bob, 'curiosity', 'CS-1001', true], [bob, 'customer_support', 'no spaces allowed', true], [bob, 'customer_support', 'CS-1001', false],
    ]) {
      await assert.rejects(() => db.query('select public.platform_admin_reveal_member($1,$2,$3,$4)', bad), (e) => e.code === '22023', JSON.stringify(bad));
    }
    const revealed = await value("select public.platform_admin_reveal_member($1,'account_recovery','cs-1001',true)", [bob]);
    assert.equal(revealed.email, 'bob@daesung.com');
    assert.equal(revealed.name, '박서준');
    assert.equal(revealed.company.businessRegistrationNumber, '9992223331');
    assert.equal(revealed.reference, 'CS-1001');
    assert.equal(JSON.stringify(revealed).includes('대표'), false, 'representative name is not part of a reveal');

    await db.exec('reset role');
    const audit = (await db.query("select resource_id, target_company_id, metadata from app.security_events where action='platform.member_revealed'")).rows;
    assert.equal(audit.length, 1);
    assert.equal(audit[0].resource_id, bob);
    assert.equal(audit[0].target_company_id, buyer);
    assert.deepEqual(audit[0].metadata, { reasonCode: 'account_recovery', incidentReference: 'CS-1001' });
    assert.ok((await db.query("select count(*)::int n from app.security_events where action='platform.member_directory_read'")).rows[0].n >= 3);
    // Daily cap: a 51st reveal in 24 hours is refused without revealing anything.
    // (claims still name the operator, so these land as the operator's own reveals)
    await db.query(`select app.security_log('platform.member_revealed',$1,null,'{}') from generate_series(1,49)`, [bob]);
    await as(operator);
    const capped = await value("select public.platform_admin_reveal_member($1,'customer_support','CS-1002',true)", [alice]);
    assert.deepEqual(capped, { error: 'DAILY_LIMIT' });

    // Account recovery is recorded only through the service role and cuts the member's sessions.
    await db.exec('reset role');
    await db.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({ role: 'service_role' })]);
    await db.exec('set role service_role');
    const preview = await value("select public.platform_ops_account_recovery($1,'cs-2001',0,false,false)", [alice]);
    assert.deepEqual(preview, { userId: alice, email: 'a******@h*****.co.kr', companyName: '(주)한***' });
    await assert.rejects(() => db.query("select public.platform_ops_account_recovery($1,'CS-2001',1,false,true)", [operator]), (e) => e.code === '22023', 'operators are not customer members');
    await db.exec('reset role');
    const aliceSessions = [randomUUID(), randomUUID()];
    await db.query('insert into auth.sessions(id,user_id) values($1,$3),($2,$3)', [...aliceSessions, alice]);
    await db.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({ role: 'service_role' })]);
    await db.exec('set role service_role');
    const recovered = await value("select public.platform_ops_account_recovery($1,'cs-2001',1,true,true)", [alice]);
    assert.equal(recovered.userId, alice);
    assert.ok(recovered.authSessionsEnded >= 2, 'every Auth session of the member is ended');
    await db.exec('reset role');
    assert.equal((await db.query('select count(*)::int n from auth.sessions where user_id=$1', [alice])).rows[0].n, 0);
    assert.ok((await db.query('select count(*)::int n from auth.sessions where user_id=$1', [operator])).rows[0].n > 0, 'other users keep their sessions');
    await db.exec('reset role');
    const recovery = (await db.query("select metadata from app.security_events where action='platform.member_mfa_reset'")).rows;
    assert.equal(recovery.length, 1);
    assert.deepEqual({ ...recovery[0].metadata, authSessionsEnded: undefined }, { incidentReference: 'CS-2001', factorsRemoved: 1, passwordResetSent: true, authSessionsEnded: undefined, via: 'ops-cli' });
    assert.equal((await db.query('select count(*)::int n from app.session_access_cutoffs where user_id=$1', [alice])).rows[0].n, 1);

    await as(operator);
    const live = await value('select public.platform_admin_live()');
    assert.ok(live.recentAdminActions.some((entry) => entry.action === 'platform.member_mfa_reset' && entry.incidentReference === 'CS-2001'));
    assert.ok(live.recentAdminActions.some((entry) => entry.action === 'platform.member_revealed' && entry.actorName === '운영자'));
  } finally { await db.close(); }
});
