import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// 체험 모드는 내 컴퓨터(npm run demo)에서만 열려야 한다. 운영 빌드에는 이 값이 없다.
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('체험 모드는 NEXT_PUBLIC_DEMO_MODE=1 일 때만 켜진다', () => {
  assert.match(read('lib/demo/enabled.ts'), /process\.env\.NEXT_PUBLIC_DEMO_MODE === '1'/);
  assert.match(JSON.parse(read('package.json')).scripts.demo, /^NEXT_PUBLIC_DEMO_MODE=1 /);
});

test('/demo 와 로그인 화면의 체험 링크는 잠금 값을 확인한다', () => {
  assert.match(read('app/demo/layout.tsx'), /if \(!DEMO_ENABLED\) notFound\(\)/);
  assert.match(read('app/login/page.tsx'), /DEMO_ENABLED \? <Link href="\/demo"/);
});

test('운영 배포 설정에는 체험 모드 값이 없다', () => {
  for (const path of ['vercel.json', 'Dockerfile', '.env.example']) assert.doesNotMatch(read(path), /NEXT_PUBLIC_DEMO_MODE/);
});
