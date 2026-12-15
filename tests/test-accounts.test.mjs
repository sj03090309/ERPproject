import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isLocalTestServer, TEST_SUPABASE_ORIGIN } from '../lib/security/local-test-server.ts';
import { pinnedTestDatabaseUrl, TEST_HOST, TEST_REF } from '../scripts/lib/test-database-url.mjs';

const PRODUCTION_ORIGIN = 'https://aaaaaaaaaaaaaaaaaaaa.supabase.co';
const registry = fileURLToPath(new URL('../lib/security/test-accounts.ts', import.meta.url));

/** 관리형 로컬 테스트 서버가 설정하는 값 그대로 */
const LOCAL_TEST_SERVER = {
  ERP_TEST_PASSWORD: 'test-only-password',
  NODE_ENV: 'development',
  NAPUM_LOCAL_TEST_MFA_BYPASS: '1',
  NAPUM_LOCAL_WEB_HOST: '127.0.0.1',
  NEXT_PUBLIC_SUPABASE_URL: TEST_SUPABASE_ORIGIN,
};

/**
 * 실제 모듈(lib/security/test-accounts.ts)을 주어진 환경만 가진 새 프로세스에서 불러
 * localTestAccounts() 결과를 받는다. 현재 셸의 환경변수는 넘기지 않는다 — 테스트가
 * 개발자의 .env 설정에 따라 우연히 통과하는 일을 막기 위해서다.
 * server-only 는 react-server 조건에서 빈 모듈이 되므로, 실제 코드를 그대로 검증할 수 있다.
 */
function accountsUnder(env) {
  const result = spawnSync(
    process.execPath,
    [
      '--conditions=react-server',
      '--input-type=module',
      '-e',
      `const m = await import(${JSON.stringify(pathToFileURL(registry).href)});
       process.stdout.write(JSON.stringify(m.localTestAccounts()));`,
    ],
    { env: { PATH: process.env.PATH, ...env }, encoding: 'utf8' },
  );
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

test('판정: 네 조건을 모두 만족할 때만 로컬 테스트 서버다', () => {
  assert.equal(isLocalTestServer(LOCAL_TEST_SERVER), true);

  // 하나라도 빠지면 거부
  for (const key of Object.keys(LOCAL_TEST_SERVER).filter((name) => name !== 'ERP_TEST_PASSWORD')) {
    const env = { ...LOCAL_TEST_SERVER, [key]: undefined };
    assert.equal(isLocalTestServer(env), false, `${key} 없이 통과함`);
  }

  assert.equal(isLocalTestServer({ ...LOCAL_TEST_SERVER, NODE_ENV: 'production' }), false);
  assert.equal(isLocalTestServer({ ...LOCAL_TEST_SERVER, NAPUM_LOCAL_TEST_MFA_BYPASS: 'true' }), false);
  assert.equal(isLocalTestServer({ ...LOCAL_TEST_SERVER, NAPUM_LOCAL_WEB_HOST: '0.0.0.0' }), false);
  assert.equal(isLocalTestServer({ ...LOCAL_TEST_SERVER, NEXT_PUBLIC_SUPABASE_URL: PRODUCTION_ORIGIN }), false);
  // 끝 슬래시 하나 달라도 통과시키지 않는다 (느슨한 비교가 운영 주소를 통과시키지 않게)
  assert.equal(isLocalTestServer({ ...LOCAL_TEST_SERVER, NEXT_PUBLIC_SUPABASE_URL: `${TEST_SUPABASE_ORIGIN}/` }), false);
});

test('테스트 계정: 로컬 테스트 서버에서만 나오고, 본서버 조건에서는 절대 나오지 않는다', () => {
  const local = accountsUnder(LOCAL_TEST_SERVER);
  assert.ok(local.length >= 4, `로컬 테스트 서버인데 계정이 ${local.length}개`);
  for (const account of local) {
    assert.match(account.email, /@erp\.test$/, '테스트 도메인이 아닌 계정이 섞였다');
    assert.ok(account.password, `${account.email} 비밀번호 없음`);
  }

  // 실제 운영 배포와 같은 조건 (Vercel: production + 운영 Supabase, 테스트 서버 표식 없음)
  assert.deepEqual(accountsUnder({ NODE_ENV: 'production', NEXT_PUBLIC_SUPABASE_URL: PRODUCTION_ORIGIN }), []);
  // 누군가 운영 주소로 개발 서버를 띄워도 나오지 않는다
  assert.deepEqual(accountsUnder({ ...LOCAL_TEST_SERVER, NEXT_PUBLIC_SUPABASE_URL: PRODUCTION_ORIGIN }), []);
  // 로컬 개발 서버라도 테스트 서버 실행기로 띄우지 않았으면 나오지 않는다
  assert.deepEqual(accountsUnder({ ...LOCAL_TEST_SERVER, NAPUM_LOCAL_TEST_MFA_BYPASS: undefined }), []);
  // 루프백이 아니면(외부에 열린 서버) 나오지 않는다
  assert.deepEqual(accountsUnder({ ...LOCAL_TEST_SERVER, NAPUM_LOCAL_WEB_HOST: '0.0.0.0' }), []);
  // 아무 설정도 없는 환경
  assert.deepEqual(accountsUnder({}), []);
});

test('테스트 계정 비밀번호는 저장소에 없고, 환경 변수가 있을 때만 나온다', async () => {
  const local = accountsUnder(LOCAL_TEST_SERVER);
  for (const account of local) assert.equal(account.password, 'test-only-password');
  // 비밀번호 값이 없으면 계정 목록 자체를 보여주지 않는다
  assert.deepEqual(accountsUnder({ ...LOCAL_TEST_SERVER, ERP_TEST_PASSWORD: undefined }), []);
  assert.deepEqual(accountsUnder({ ...LOCAL_TEST_SERVER, ERP_TEST_PASSWORD: '' }), []);

  const source = await readFile(registry, 'utf8');
  assert.doesNotMatch(source, /password:\s*['"`]/, 'test-accounts.ts 에 비밀번호 글자가 들어 있다');
  const seed = await readFile(new URL('../supabase/seed.sql', import.meta.url), 'utf8');
  assert.match(seed, /v_password\s+text\s*:=\s*nullif\(current_setting\('app\.test_password', true\), ''\)/, 'seed.sql 은 비밀번호를 세션 설정에서 받아야 한다');
  assert.doesNotMatch(seed, /v_password\s+text\s*:=\s*'/, 'seed.sql 에 비밀번호 글자가 들어 있다');
});

test('계정 확인 명령은 테스트 DB 에만 접속하고, 운영·다른 주소는 거부한다', () => {
  // 기존 .env.migration.local 형식(비밀번호만) → 고정된 테스트 주소로 만들어진다
  const fromPassword = pinnedTestDatabaseUrl('s3cret');
  assert.equal(fromPassword.username, `postgres.${TEST_REF}`);
  assert.equal(fromPassword.hostname, TEST_HOST);

  // 전체 URL 로 적어도 테스트 프로젝트면 통과
  assert.equal(
    pinnedTestDatabaseUrl(`postgresql://postgres.${TEST_REF}:pw@${TEST_HOST}:5432/postgres`).hostname,
    TEST_HOST,
  );

  const rejected = [
    // 운영 프로젝트 (ref · 지역 · 호스트 모두 운영)
    'postgresql://postgres.aaaaaaaaaaaaaaaaaaaa:pw@aws-0-ap-northeast-2.pooler.supabase.com:5432/postgres',
    // 사용자명은 테스트인데 호스트가 운영 지역
    `postgresql://postgres.${TEST_REF}:pw@aws-0-ap-northeast-2.pooler.supabase.com:5432/postgres`,
    // 호스트는 테스트인데 사용자명이 운영 ref
    `postgresql://postgres.aaaaaaaaaaaaaaaaaaaa:pw@${TEST_HOST}:5432/postgres`,
    // 직접 접속(풀러 아님)·다른 포트·다른 DB·비밀번호 없음
    `postgresql://postgres:pw@db.${TEST_REF}.supabase.co:5432/postgres`,
    `postgresql://postgres.${TEST_REF}:pw@${TEST_HOST}:6543/postgres`,
    `postgresql://postgres.${TEST_REF}:pw@${TEST_HOST}:5432/other`,
    `postgresql://postgres.${TEST_REF}@${TEST_HOST}:5432/postgres`,
    // 엉뚱한 곳
    'postgresql://postgres.x:pw@evil.example.com:5432/postgres',
    'https://postgres.mjawogjncaxksgjrxput:pw@aws-0-ap-northeast-1.pooler.supabase.com:5432/postgres',
  ];
  for (const url of rejected) {
    assert.throws(() => pinnedTestDatabaseUrl(url), /테스트 프로젝트를 가리키지 않습니다/, `거부되지 않음: ${url.replace(/:pw@/, ':***@')}`);
  }

  assert.throws(() => pinnedTestDatabaseUrl(''), /비어 있습니다/);
  assert.throws(() => pinnedTestDatabaseUrl('[YOUR-PASSWORD]'), /비어 있습니다/);
});


test('iOS Debug 빌드의 테스트 서버 계정 목록이 웹 목록과 같고, Debug 전용으로만 컴파일된다', async () => {
  const swift = await readFile(new URL('../ios/Moarc/Auth/TestAccountsPanel.swift', import.meta.url), 'utf8');
  // 파일 전체가 #if DEBUG ... #endif 로 감싸져야 Release 바이너리에 비밀번호가 들어가지 않는다.
  assert.match(swift.trimStart(), /^#if DEBUG\n/);
  assert.match(swift.trimEnd(), /\n#endif$/);
  const block = swift.slice(swift.indexOf('// BEGIN test-server accounts'), swift.indexOf('// END test-server accounts'));
  // iOS 도 비밀번호는 저장소에 두지 않고 환경 변수(testPassword)에서 받는다.
  assert.doesNotMatch(block, /password:\s*"[^"]/, 'iOS 테스트 서버 계정에 비밀번호 글자가 들어 있다');
  const ios = [...block.matchAll(/TestAccount\(email: "([^"]+)", password: testPassword, company: "([^"]+)"/g)]
    .map(([, email, company]) => ({ email, company }));
  const web = accountsUnder(LOCAL_TEST_SERVER).map(({ email, company }) => ({ email, company }));
  assert.ok(web.length > 0);
  assert.deepEqual(ios, web);
  // iOS 앱의 테스트 Supabase 판정 상수도 웹과 같아야 한다.
  const environment = await readFile(new URL('../ios/Moarc/Core/AppEnvironment.swift', import.meta.url), 'utf8');
  assert.ok(environment.includes(`static let testSupabaseOrigin = "${TEST_SUPABASE_ORIGIN}"`));
});
