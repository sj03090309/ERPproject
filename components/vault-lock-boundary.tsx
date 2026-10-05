'use client';

import { useEffect } from 'react';
import { lockVault } from '@/lib/local/vault-session';

/** 로그인한 업무 화면을 벗어나면(로그아웃·세션 만료·중지 안내 등) 열린 장부를 메모리에서 지운다. */
export function VaultLockBoundary() {
  useEffect(() => lockVault, []);
  return null;
}
