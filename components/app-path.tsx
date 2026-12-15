'use client';

import { createContext, useContext, type ReactNode } from 'react';

/** 체험 모드(/demo)는 같은 업무 화면을 다른 주소 아래에서 쓴다. 화면 안의 링크는 모두 이 앞머리를 붙인다. */
const AppBase = createContext('');

export function AppBaseProvider({ base, children }: { base: string; children: ReactNode }) {
  return <AppBase.Provider value={base}>{children}</AppBase.Provider>;
}

export function useAppPath() {
  const base = useContext(AppBase);
  return (path: string) => base + path;
}

export function useIsDemo() {
  return useContext(AppBase) !== '';
}
