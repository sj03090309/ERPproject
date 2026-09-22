import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseEnv } from 'node:util';

async function optionalEnv(path) {
  try {
    return parseEnv(await readFile(path, 'utf8'));
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw error;
  }
}

function origin(value, label) {
  if (!value) throw new Error(`${label} 설정이 필요합니다.`);
  const url = new URL(value);
  if (!['https:', 'http:'].includes(url.protocol)) throw new Error(`${label} 주소가 올바르지 않습니다.`);
  return url.origin;
}

export function assertDistinctSupabase(localUrl, productionUrl) {
  if (origin(localUrl, '로컬 Supabase') === origin(productionUrl, '운영 Supabase')) {
    throw new Error('로컬 테스트 서버와 본서버가 같은 Supabase 프로젝트를 사용합니다. 운영 데이터 변경을 막기 위해 시작을 거부했습니다. 별도 테스트 프로젝트와 게이트웨이 설정을 준비하세요.');
  }
}

export async function assertLocalIsolation(root, gatewayUrl) {
  const local = await optionalEnv(join(root, '.env.local'));
  const production = await optionalEnv(join(root, '.vercel/.env.production.local'));
  const localUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || local?.NEXT_PUBLIC_SUPABASE_URL;
  const productionUrl = process.env.NAPUM_PRODUCTION_SUPABASE_URL || production?.NEXT_PUBLIC_SUPABASE_URL;
  if (!productionUrl) {
    console.warn('운영 Supabase URL이 없어 로컬/운영 DB 분리를 자동 확인하지 못했습니다. 배포 전 별도 프로젝트인지 확인하세요.');
    return;
  }
  assertDistinctSupabase(localUrl, productionUrl);
  if (gatewayUrl && origin(gatewayUrl, '로컬 게이트웨이 Supabase') !== origin(localUrl, '로컬 Supabase')) {
    throw new Error('로컬 웹과 게이트웨이가 서로 다른 Supabase 프로젝트를 가리킵니다.');
  }
}
