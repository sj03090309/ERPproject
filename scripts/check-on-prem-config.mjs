import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';

const path = process.argv[2] ?? 'deploy/on-prem/.env';
if (!existsSync(path)) {
  console.error(`${path} 파일이 없습니다. .env.example을 복사한 뒤 값을 입력해 주세요.`);
  process.exit(1);
}
loadEnvFile(path);

const errors = [];
const required = (name) => {
  const value = process.env[name]?.trim();
  if (!value || /replace(?:_|-)?(?:me|with)|example-company/.test(value)) errors.push(`${name}: 실제 값을 입력해 주세요.`);
  return value ?? '';
};
const httpsOrigin = (name) => {
  const value = required(name);
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/') {
      errors.push(`${name}: 경로가 없는 HTTPS 주소여야 합니다.`);
    }
    return url;
  } catch {
    errors.push(`${name}: 올바른 주소가 아닙니다.`);
    return null;
  }
};

httpsOrigin('SITE_URL');
const supabase = httpsOrigin('SUPABASE_PUBLIC_URL');
if (supabase?.hostname.endsWith('.supabase.co')) {
  errors.push('SUPABASE_PUBLIC_URL이 관리형 Supabase 주소입니다. 온프레미스 주소를 입력해 주세요.');
}
if (required('GATEWAY_SHARED_KEY').length < 32) errors.push('GATEWAY_SHARED_KEY: 32자 이상이어야 합니다.');
if (required('BUSINESS_VERIFICATION_SECRET').length < 64) errors.push('BUSINESS_VERIFICATION_SECRET: 64자 이상이어야 합니다.');
required('SUPABASE_PUBLISHABLE_KEY');

const databaseUrl = required('GATEWAY_DATABASE_URL');
try {
  const url = new URL(databaseUrl);
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') errors.push('GATEWAY_DATABASE_URL: PostgreSQL 주소여야 합니다.');
  if (url.username !== 'napum_gateway_login') errors.push('GATEWAY_DATABASE_URL: napum_gateway_login 전용 계정을 사용해 주세요.');
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (!loopback && url.searchParams.get('sslmode') !== 'verify-full') errors.push('GATEWAY_DATABASE_URL: 원격 DB는 sslmode=verify-full이 필요합니다.');
} catch {
  errors.push('GATEWAY_DATABASE_URL: 올바른 PostgreSQL 주소가 아닙니다.');
}

if (errors.length) {
  console.error(['온프레미스 설정을 확인해 주세요.', ...errors.map((error) => `- ${error}`)].join('\n'));
  process.exit(1);
}
console.log('온프레미스 설정 형식이 올바릅니다. 비밀값 자체는 출력하지 않았습니다.');
