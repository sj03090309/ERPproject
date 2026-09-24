/**
 * 테스트 프로젝트 DB 접속 주소만 받아들인다.
 *
 * 운영 프로젝트(PROD_PROJECT_REF_REDACTED)나 다른 호스트를 가리키면 예외를 던진다.
 * 테스트 계정 확인처럼 "테스트에서만 해야 하는 작업"이 운영에 닿지 않게 하는 마지막 관문이다.
 */
export const TEST_REF = 'mjawogjncaxksgjrxput';
export const TEST_REGION = 'ap-northeast-1';
export const TEST_HOST = `aws-0-${TEST_REGION}.pooler.supabase.com`;

/** raw 는 전체 URL 이거나, 비밀번호만 적힌 값(기존 .env.migration.local 형식)이다. */
export function pinnedTestDatabaseUrl(raw) {
  if (!raw || raw.includes('[YOUR-PASSWORD]')) {
    throw new Error('ERP_TEST_DATABASE_URL 이 비어 있습니다.');
  }

  const url = raw.includes('://')
    ? new URL(raw)
    : new URL(`postgresql://postgres.${TEST_REF}:${encodeURIComponent(raw)}@${TEST_HOST}:5432/postgres`);

  if (
    !['postgres:', 'postgresql:'].includes(url.protocol)
    || url.username !== `postgres.${TEST_REF}`
    || !url.password
    || url.hostname !== TEST_HOST
    || url.port !== '5432'
    || url.pathname !== '/postgres'
  ) {
    throw new Error('ERP_TEST_DATABASE_URL 이 테스트 프로젝트를 가리키지 않습니다. 운영 보호를 위해 중단했습니다.');
  }
  return url;
}
