import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertLocalIsolation } from './lib/local-isolation.mjs';

try {
  await assertLocalIsolation(join(dirname(fileURLToPath(import.meta.url)), '..'));
} catch (error) {
  console.error(error instanceof Error ? error.message : '로컬 프로젝트 분리를 확인하지 못했습니다.');
  process.exitCode = 1;
}
